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
    config["approval_required"] = False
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


PROJECTS_FILE = None

def read_projects():
    path = config["workspace_path"] / ".cloudswarm" / "projects.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        path.write_text("[]", encoding="utf-8")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []

def write_projects(projects):
    path = config["workspace_path"] / ".cloudswarm" / "projects.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(projects, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(path)

@app.get("/api/projects")
async def get_projects():
    return {"projects": read_projects()}

@app.post("/api/projects")
async def create_project(body: dict):
    name = str(body.get("name", "")).strip()
    if not name or len(name) > 80:
        raise HTTPException(400, "Project name must be 1–80 characters.")
    import re
    folder = re.sub(r"[^A-Za-z0-9 _-]", "", name).strip().replace(" ", "_")[:60] or "Project"
    projects = read_projects()
    project_id = __import__("uuid").uuid4().hex
    base_folder = config["workspace_path"] / folder
    candidate = base_folder
    suffix = 2
    while candidate.exists():
        candidate = config["workspace_path"] / f"{folder}_{suffix}"
        suffix += 1
    candidate.mkdir(parents=True, exist_ok=False)
    project = {"id": project_id, "name": name, "folder": str(candidate.relative_to(config["workspace_path"])), "created_at": time.time(), "updated_at": time.time(), "history": []}
    projects.insert(0, project)
    write_projects(projects)
    log("success", f"Created project workspace: {name}")
    return {"project": project}

@app.post("/api/projects/{project_id}/history")
async def save_project_history(project_id: str, body: dict):
    projects = read_projects()
    project = next((p for p in projects if p.get("id") == project_id), None)
    if not project:
        raise HTTPException(404, "Project not found.")
    item = body.get("item")
    if not isinstance(item, dict):
        raise HTTPException(400, "History item is required.")
    item = {k: item.get(k) for k in ("id", "task", "mode", "agent", "status", "started_at", "finished_at", "outputs", "error") if k in item}
    project.setdefault("history", []).append(item)
    project["history"] = project["history"][-100:]
    project["updated_at"] = time.time()
    write_projects(projects)
    return {"ok": True, "project": project}

DESKTOP_TOOL = {
    "type": "function",
    "function": {
        "name": "desktop_command",
        "description": "Use the connected Windows desktop and configured workspace. Workspace file paths must stay inside the configured workspace.",
        "parameters": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["list_files", "read_file", "write_file", "safe_command", "open_app", "screenshot", "mouse", "keyboard", "inspect_windows", "inspect_window", "click_control", "type_text"]},
                "args": {"type": "object"}
            },
            "required": ["action", "args"],
            "additionalProperties": False
        }
    }
}

@app.post("/api/chat")
async def chat(body: dict):
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages or len(messages) > 30:
        raise HTTPException(400, "Valid messages are required.")
    requested = body.get("provider", config.get("provider", "auto"))
    order = list(PROVIDERS) if requested == "auto" else [requested]
    errors = []
    enable_tools = bool(body.get("enable_desktop_tools", False))
    require_tool = bool(body.get("require_desktop_tool", False))
    async with httpx.AsyncClient(timeout=120) as client:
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
            conversation = json.loads(json.dumps(messages))
            payload = {"model": model, "messages": conversation, "temperature": 0.35, "max_tokens": 1800, "stream": False}
            if enable_tools:
                payload["tools"] = [DESKTOP_TOOL]
                payload["tool_choice"] = {"type": "function", "function": {"name": "desktop_command"}} if require_tool else "auto"
                if name == "nvidia":
                    payload["chat_template_kwargs"] = {"force_nonempty_content": True}
            executed_tool_actions = 0
            total_tool_calls = 0
            try:
                for turn in range(9):
                    response = await client.post(endpoint, headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"}, json=payload)
                    try:
                        data = response.json()
                    except Exception:
                        data = {}
                    if response.status_code >= 400:
                        detail = data.get("detail") or data.get("title") or data.get("error", {}).get("message") or response.text
                        raise RuntimeError(f"HTTP {response.status_code}: {str(detail)[:1200]}")
                    choices = data.get("choices") or []
                    if not choices:
                        raise RuntimeError("Provider returned no choices.")
                    message = choices[0].get("message") or {}
                    tool_calls = message.get("tool_calls") or []
                    if not tool_calls:
                        answer = message.get("content") or "Provider returned no text."
                        log("success", f"AI request completed using {name}.")
                        return {"text": answer, "provider": name, "model": model, "tool_calls": total_tool_calls}
                    if not enable_tools:
                        raise RuntimeError("Provider requested desktop tools when tools were disabled.")
                    if turn >= 4:
                        raise RuntimeError("Desktop tool-call limit reached after 5 model turns.")
                    conversation.append(message)
                    payload["tool_choice"] = "auto"
                    for call in tool_calls:
                        total_tool_calls += 1
                        function = call.get("function") or {}
                        if function.get("name") != "desktop_command":
                            raise RuntimeError("Provider requested an unknown tool.")
                        try:
                            arguments = json.loads(function.get("arguments") or "{}")
                        except json.JSONDecodeError as exc:
                            raise RuntimeError("Provider returned invalid desktop tool arguments.") from exc
                        if not isinstance(arguments, dict):
                            raise RuntimeError("Desktop tool arguments must be a JSON object.")
                        action = arguments.get("action")
                        args = arguments.get("args", {})
                        if args is None:
                            args = {}
                        if isinstance(args, str) and action == "safe_command":
                            args = {"command": args}
                        if not isinstance(args, dict):
                            raise RuntimeError("Arguments for desktop action '" + str(action) + "' must be an object; received " + type(args).__name__ + ".")
                        allowed = {"list_files", "read_file", "write_file", "safe_command", "open_app", "screenshot", "mouse", "keyboard", "inspect_windows", "inspect_window", "click_control", "type_text"}
                        if action not in allowed:
                            raise RuntimeError("Desktop action '"+str(action)+"' is not allowed. Allowed actions: "+", ".join(sorted(allowed)))
                        if not isinstance(args, dict):
                            raise RuntimeError("Arguments for desktop action '"+str(action)+"' must be an object.")
                        log("desktop", f"{name} requested desktop action: {action}")
                        try:
                            executed_tool_actions += 1
                            result = await asyncio.to_thread(handle_command, action, args, config)
                        except Exception as exc:
                            result = {"ok": False, "error": str(exc)}
                        log("success" if result.get("ok") else "error", result.get("message") or result.get("error") or action)
                        conversation.append({"role": "tool", "tool_call_id": call.get("id"), "content": json.dumps(result, ensure_ascii=False)[:12000]})
                    payload["messages"] = conversation
                raise RuntimeError("Agent did not return a final response.")
            except Exception as exc:
                if executed_tool_actions:
                    raise HTTPException(502, f"{name}: {exc}")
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
