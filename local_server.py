import asyncio
import base64
import io
import json
import os
import time
from pathlib import Path
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import httpx

from bridge.bridge import handle_command

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "bridge" / "config.json"
PROVIDERS = {
    "openrouter": ("https://openrouter.ai/api/v1/chat/completions", "OPENROUTER_API_KEY", "openai/gpt-oss-20b"),
    "nvidia": ("https://integrate.api.nvidia.com/v1/chat/completions", "NVIDIA_API_KEY", "nvidia/nemotron-3-nano-30b-a3b"),
    "groq": ("https://api.groq.com/openai/v1/chat/completions", "GROQ_API_KEY", "llama-3.3-70b-versatile"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "GEMINI_API_KEY", "gemini-2.5-flash"),
}
app = FastAPI(title="CloudSwarm Local")
ALLOWED_ORIGINS = ["https://kkeeqeqeqe.github.io", "http://127.0.0.1:5500", "http://localhost:5500"]
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_methods=["GET", "POST", "OPTIONS"], allow_headers=["content-type"])
clients = set()
events = []
last_seen = None
config = {}
busy = False

def load_config():
    global config
    if not CONFIG_PATH.exists():
        raise RuntimeError("Missing bridge/config.json. Copy bridge/config.example.json to bridge/config.json and edit it.")
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    if not config.get("workspace"):
        raise RuntimeError("Set a workspace folder in bridge/config.json.")
    workspace = Path(config["workspace"]).expanduser().resolve()
    workspace.mkdir(parents=True, exist_ok=True)
    config["workspace_path"] = workspace
    return config

def log(kind, message):
    event = {"type": kind, "message": message, "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    events.append(event)
    del events[:-100]
    payload = {"type": "event", "event": event}
    for ws in list(clients):
        try:
            asyncio.get_running_loop().create_task(ws.send_json(payload))
        except Exception:
            pass

@app.on_event("startup")
async def startup():
    load_config()
    print("CloudSwarm local server ready at http://127.0.0.1:8765")
    print("Workspace:", config["workspace_path"])
    print("AI keys are read only from bridge/config.json.")

@app.get("/api/health")
async def health():
    return {"ok": True, "app": "CloudSwarm Local", "time": time.time()}

@app.get("/api/status")
async def status():
    return {"connected": True, "lastSeen": last_seen}

@app.get("/api/events")
async def get_events():
    return {"events": events[-60:]}

@app.post("/api/chat")
async def chat(body: dict):
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages or len(messages) > 30:
        raise HTTPException(400, "Valid messages are required.")
    requested = body.get("provider", config.get("provider", "auto"))
    order = list(PROVIDERS) if requested == "auto" else [requested]
    errors = []
    async with httpx.AsyncClient(timeout=90) as client:
        for name in order:
            if name not in PROVIDERS:
                errors.append(f"{name}: unsupported provider")
                continue
            endpoint, key_name, default_model = PROVIDERS[name]
            key = config.get("providers", {}).get(key_name) or os.getenv(key_name)
            if not key:
                errors.append(f"{name}: missing {key_name}")
                continue
            model = body.get("model") or config.get("models", {}).get(name) or default_model
            try:
                response = await client.post(endpoint, headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"}, json={"model": model, "messages": messages, "temperature": 0.35, "max_tokens": 1800, "stream": False})
                data = response.json()
                if response.status_code >= 400:
                    raise RuntimeError(data.get("error", {}).get("message", f"HTTP {response.status_code}"))
                text = data.get("choices", [{}])[0].get("message", {}).get("content", "Provider returned no text.")
                log("success", f"AI request completed using {name}.")
                return {"text": text, "provider": name, "model": model}
            except Exception as exc:
                errors.append(f"{name}: {exc}")
    raise HTTPException(502, "No AI provider succeeded. " + " | ".join(errors))

@app.post("/api/desktop/command")
async def desktop_command(body: dict):
    action = body.get("action")
    args = body.get("args") or {}
    try:
        result = await asyncio.to_thread(handle_command, action, args, config)
        log("success" if result.get("ok") else "error", result.get("message", action or "Desktop action"))
        return result
    except Exception as exc:
        log("error", str(exc))
        raise HTTPException(400, str(exc))

@app.websocket("/api/live")
async def live(websocket: WebSocket):
    if websocket.headers.get("origin") not in ALLOWED_ORIGINS:
        await websocket.close(code=1008)
        return
    await websocket.accept()
    clients.add(websocket)
    await websocket.send_json({"type": "snapshot", "connected": True, "events": events[-60:]})
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        clients.discard(websocket)

async def screen_broadcast():
    if not config.get("screen_stream_enabled", False):
        return
    from mss import mss
    from PIL import Image
    fps = max(1, min(2, int(config.get("screen_fps", 1))))
    max_width = max(480, min(1200, int(config.get("screen_width", 900))))
    while True:
        await asyncio.sleep(1 / fps)
        if not clients:
            continue
        try:
            def capture():
                with mss() as sct:
                    shot = sct.grab(sct.monitors[1])
                    image = Image.frombytes("RGB", shot.size, shot.rgb)
                    image.thumbnail((max_width, max_width))
                    buffer = io.BytesIO()
                    image.save(buffer, format="JPEG", quality=40, optimize=True)
                    return base64.b64encode(buffer.getvalue()).decode("ascii")
            data = await asyncio.to_thread(capture)
            for ws in list(clients):
                await ws.send_json({"type": "screen_frame", "data": data})
        except Exception:
            await asyncio.sleep(3)

@app.on_event("startup")
async def start_screen_task():
    if config.get("screen_stream_enabled", False):
        asyncio.create_task(screen_broadcast())

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("local_server:app", host="127.0.0.1", port=8765, log_level="warning")
