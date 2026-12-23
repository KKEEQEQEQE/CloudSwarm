import asyncio
import base64
import json
import io
import os
import subprocess
import sys
import uuid
from pathlib import Path
from urllib.parse import urlencode

import websockets

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config.json"
SAFE_COMMANDS = {
    "whoami": ["whoami"],
    "pwd": ["cmd", "/c", "cd"],
    "python --version": ["python", "--version"],
    "git --version": ["git", "--version"],
    "dir": ["cmd", "/c", "dir"]
}
APPROVED_APPS = {
    "RobloxStudioBeta": ["RobloxStudioBeta.exe"],
    "Blender": ["blender.exe"],
    "notepad": ["notepad.exe"],
    "explorer": ["explorer.exe"]
}


def find_app_executable(app):
    import os
    import shutil
    roots = [
        Path(os.environ.get("LOCALAPPDATA", "")) / "Roblox" / "Versions",
        Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Roblox" / "Versions",
        Path(os.environ.get("ProgramFiles(x86)", "C:/Program Files (x86)")) / "Roblox" / "Versions",
        Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Blender Foundation",
        Path(os.environ.get("ProgramFiles(x86)", "C:/Program Files (x86)")) / "Blender Foundation",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Blender Foundation"
    ]
    if app == "notepad":
        candidate = Path(os.environ.get("WINDIR", "C:/Windows")) / "System32" / "notepad.exe"
        if candidate.is_file():
            return candidate
    if app == "explorer":
        candidate = Path(os.environ.get("WINDIR", "C:/Windows")) / "explorer.exe"
        if candidate.is_file():
            return candidate
    executable = "RobloxStudioBeta.exe" if app == "RobloxStudioBeta" else "blender.exe"
    found = shutil.which(executable)
    if found:
        return Path(found)
    for root in roots:
        if not root.exists():
            continue
        matches = list(root.glob(f"version-*/{executable}")) if app == "RobloxStudioBeta" else list(root.glob(f"*/{executable}")) + list(root.glob(executable))
        if matches:
            return matches[-1]
    raise FileNotFoundError(f"Could not locate {executable}.")

def load_config():
    if not CONFIG_PATH.exists():
        raise SystemExit("Missing bridge/config.json. Copy config.example.json and configure it first.")
    data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    for key in ("worker_url", "access_token", "workspace"):
        if not data.get(key):
            raise SystemExit(f"Missing config value: {key}")
    workspace = Path(data["workspace"]).expanduser().resolve()
    workspace.mkdir(parents=True, exist_ok=True)
    data["workspace_path"] = workspace
    return data

def approve(description, config):
    if not config.get("approval_required", True):
        return True
    answer = input(f"\n[CloudSwarm approval] {description}\nAllow? [y/N]: ").strip().lower()
    return answer == "y"

def safe_path(config, relative):
    root = config["workspace_path"]
    target = (root / (relative or ".")).resolve()
    if target != root and root not in target.parents:
        raise ValueError("Path is outside the configured workspace.")
    return target

def handle_command(action, args, config):
    workspace = config["workspace_path"]
    if action == "list_files":
        target = safe_path(config, args.get("path", "."))
        if not target.exists():
            raise FileNotFoundError("Path does not exist.")
        if not target.is_dir():
            return {"ok": True, "message": "File details", "items": [{"name": target.name, "type": "file", "bytes": target.stat().st_size}]}
        items = [{"name": p.name, "type": "directory" if p.is_dir() else "file", "bytes": p.stat().st_size if p.is_file() else 0} for p in sorted(target.iterdir())[:300]]
        return {"ok": True, "message": f"Listed {len(items)} items.", "items": items}
    if action == "read_file":
        target = safe_path(config, args.get("path", ""))
        if not target.is_file():
            raise FileNotFoundError("File not found in workspace.")
        if target.stat().st_size > 500_000:
            raise ValueError("File is larger than the 500 KB read limit.")
        return {"ok": True, "message": target.read_text(encoding="utf-8", errors="replace")}
    if action == "write_file":
        target = safe_path(config, args.get("path", ""))
        content = str(args.get("content", ""))
        if len(content.encode("utf-8")) > 500_000:
            raise ValueError("File exceeds the 500 KB write limit.")
        if not approve(f"Write or replace workspace file: {target}", config):
            raise PermissionError("User denied file write.")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return {"ok": True, "message": f"Saved {target.relative_to(workspace)}"}
    if action == "safe_command":
        command = args.get("command", "")
        if command not in SAFE_COMMANDS:
            raise ValueError("Command is not on the safe command allowlist.")
        if not approve(f"Run command: {command}", config):
            raise PermissionError("User denied command.")
        result = subprocess.run(SAFE_COMMANDS[command], cwd=workspace, capture_output=True, text=True, timeout=20, shell=False)
        return {"ok": result.returncode == 0, "message": (result.stdout + result.stderr)[-12000:], "returncode": result.returncode}
    if action == "open_app":
        app = args.get("app", "")
        if app not in APPROVED_APPS:
            raise ValueError("Application is not on the approved app list.")
        if not approve(f"Launch application: {app}", config):
            raise PermissionError("User denied app launch.")
        executable = find_app_executable(app)
        subprocess.Popen([str(executable)], shell=False)
        return {"ok": True, "message": f"Launch request sent for {app}."}
    if action == "screenshot":
        from mss import mss
        from PIL import Image
        if not approve("Capture a screenshot of the current desktop", config):
            raise PermissionError("User denied screenshot.")
        with mss() as sct:
            shot = sct.grab(sct.monitors[1])
            image = Image.frombytes("RGB", shot.size, shot.rgb)
            path = workspace / "cloudswarm-screen.png"
            image.save(path)
        return {"ok": True, "message": f"Screenshot saved to workspace: {path.name}"}
    if action in ("mouse", "keyboard"):
        if not config.get("allow_mouse_keyboard", False):
            raise PermissionError("Mouse/keyboard control is disabled in bridge/config.json.")
        if not approve(f"Allow desktop {action} action", config):
            raise PermissionError("User denied desktop input.")
        import pyautogui
        if action == "mouse":
            x, y = int(args.get("x", 0)), int(args.get("y", 0))
            pyautogui.moveTo(x, y, duration=0.2)
            if args.get("click"):
                pyautogui.click()
        else:
            text = str(args.get("text", ""))[:300]
            pyautogui.write(text, interval=0.02)
        return {"ok": True, "message": f"Desktop {action} action completed."}
    if action == "inspect_windows":
        from pywinauto import Desktop
        rows = []
        for window in Desktop(backend="uia").windows():
            title = window.window_text()
            if title:
                rows.append({"title": title[:180], "handle": int(window.handle), "visible": bool(window.is_visible())})
        return {"ok": True, "message": f"Found {len(rows)} windows.", "windows": rows[:80]}
    if action == "inspect_window":
        from pywinauto import Desktop
        title = str(args.get("title", ""))
        if not title:
            raise ValueError("Enter a window title.")
        matches = Desktop(backend="uia").windows(title_re=".*" + __import__("re").escape(title) + ".*")
        if not matches:
            raise FileNotFoundError("No matching window was found.")
        controls = []
        for control in matches[0].descendants()[:180]:
            info = control.element_info
            controls.append({"name": (info.name or "")[:120], "type": info.control_type, "automation_id": info.automation_id, "enabled": bool(control.is_enabled()), "visible": bool(control.is_visible())})
        return {"ok": True, "message": f"Inspected {len(controls)} UI controls.", "controls": controls}
    if action == "click_control":
        if not config.get("allow_mouse_keyboard", False):
            raise PermissionError("Desktop input is disabled in bridge/config.json.")
        from pywinauto import Desktop
        title = str(args.get("title", ""))
        target = str(args.get("control", ""))
        if not title or not target:
            raise ValueError("Window title and control name or automation ID are required.")
        if not approve(f"Click UI control '{target}' in '{title}'", config):
            raise PermissionError("User denied UI control click.")
        matches = Desktop(backend="uia").windows(title_re=".*" + __import__("re").escape(title) + ".*")
        if not matches:
            raise FileNotFoundError("Window not found.")
        for control in matches[0].descendants():
            info = control.element_info
            if target == (info.name or "") or target == (info.automation_id or ""):
                control.click_input()
                return {"ok": True, "message": f"Clicked {target}."}
        raise FileNotFoundError("No matching accessible UI control was found.")
    if action == "type_text":
        if not config.get("allow_mouse_keyboard", False):
            raise PermissionError("Desktop input is disabled in bridge/config.json.")
        if not approve("Type text into the currently focused application", config):
            raise PermissionError("User denied text entry.")
        import pyautogui
        text = str(args.get("text", ""))[:500]
        pyautogui.write(text, interval=0.015)
        return {"ok": True, "message": f"Typed {len(text)} characters."}
    raise ValueError("Unknown action.")

async def stream_screen(socket, config):
    if not config.get("screen_stream_enabled", False):
        return
    from mss import mss
    from PIL import Image
    fps = max(1, min(3, int(config.get("screen_fps", 1))))
    max_width = max(480, min(1600, int(config.get("screen_width", 1000))))
    def capture():
        with mss() as sct:
            shot = sct.grab(sct.monitors[1])
            image = Image.frombytes("RGB", shot.size, shot.rgb)
            image.thumbnail((max_width, max_width))
            buffer = io.BytesIO()
            image.save(buffer, format="JPEG", quality=48, optimize=True)
            return base64.b64encode(buffer.getvalue()).decode("ascii"), image.width, image.height
    while True:
        try:
            data, width, height = await asyncio.to_thread(capture)
            await socket.send(json.dumps({"type":"screen_frame","data":data,"width":width,"height":height}))
            await asyncio.sleep(1 / fps)
        except asyncio.CancelledError:
            raise
        except Exception:
            return

async def main():
    config = load_config()
    base = config["worker_url"].rstrip("/")
    if base.startswith("https://"):
        ws_base = "wss://" + base[8:]
    elif base.startswith("http://"):
        ws_base = "ws://" + base[7:]
    else:
        raise SystemExit("worker_url must begin with https:// or http://")
    url = ws_base + "/connect?" + urlencode({"token": config["access_token"]})
    print("CloudSwarm Windows bridge starting.")
    print("Workspace:", config["workspace_path"])
    print("Mouse/keyboard:", "enabled (approval required)" if config.get("allow_mouse_keyboard") else "disabled")
    print("Screen stream:", "enabled" if config.get("screen_stream_enabled") else "disabled")
    while True:
        try:
            async with websockets.connect(url, ping_interval=20, ping_timeout=20, max_size=2_000_000) as socket:
                print("Connected to CloudSwarm. Press Ctrl+C to stop.")
                await socket.send(json.dumps({"type": "info", "message": "Windows bridge ready."}))
                stream_task = asyncio.create_task(stream_screen(socket, config))
                try:
                    async for raw in socket:
                        try:
                            packet = json.loads(raw)
                            if packet.get("type") != "command":
                                continue
                            try:
                                result = await asyncio.to_thread(handle_command, packet.get("action"), packet.get("args", {}), config)
                            except Exception as exc:
                                result = {"ok": False, "error": str(exc), "message": str(exc)}
                            result.update({"type": "result", "id": packet.get("id")})
                            await socket.send(json.dumps(result))
                        except Exception as exc:
                            print("Message error:", exc)
                finally:
                    stream_task.cancel()
                    await asyncio.gather(stream_task, return_exceptions=True)
        except KeyboardInterrupt:
            print("\nBridge stopped.")
            return
        except Exception as exc:
            print("Connection lost:", exc, "- retrying in 5 seconds.")
            await asyncio.sleep(5)

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
