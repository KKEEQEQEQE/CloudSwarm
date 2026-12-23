# CloudSwarm

CloudSwarm is a lightweight local-first multi-agent desktop workspace. The dashboard is a static GitHub Pages site. A small Python service runs on your Windows PC, calls cloud AI providers, and performs explicitly approved desktop actions.

## Architecture

- **Dashboard:** GitHub Pages, served from this repository.
- **Local controller:** Python/FastAPI bound only to `127.0.0.1`; it is not exposed to your network.
- **AI:** NVIDIA NIM, Groq, OpenRouter, or Gemini APIs. Models run in the cloud, not on your PC.
- **Desktop bridge:** The local controller uses Windows UI Automation and a restricted workspace for file operations.

No Cloudflare, Render, or other backend hosting account is needed. Your PC must be on while you use the agents. AI provider API usage may have free-tier quotas and is not guaranteed to be unlimited.

## Quick start (Windows)

1. Download or clone this repository.
2. Install Python 3.11+.
3. Open PowerShell in the repository folder and run:

   ```powershell
   py -3 -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r bridge/requirements.txt
   Copy-Item bridge/config.example.json bridge/config.json
   notepad bridge/config.json
   ```

4. In `bridge/config.json`, set at least one provider API key and choose a workspace folder. API keys stay in this local file and are not committed to Git.
5. Start CloudSwarm:

   ```powershell
   .\.venv\Scripts\python.exe local_server.py
   ```

6. Open the GitHub Pages dashboard: `https://KKEEQEQEQE.github.io/CloudSwarm/`
7. In Settings, use the local API address `http://127.0.0.1:8765`, choose your provider, and test the connection.

The controller binds to localhost only. It does not accept connections from other computers on your Wi-Fi. Keep the terminal open while CloudSwarm is in use; press Ctrl+C to stop it.

## Performance

- AI inference happens on provider servers, not your PC.
- The local controller is idle except when requests are made.
- Screen streaming is off by default. Enable it only if needed; it captures at a low frame rate and only while a dashboard is connected.
- Avoid running multiple swarms at once. The dashboard runs one task at a time.
- Roblox Studio, Blender, and other applications still use their normal system resources.

## Safety

- The server listens only on `127.0.0.1`, never `0.0.0.0`.
- File access is limited to the configured workspace.
- App launches, commands, file writes, and desktop input require local terminal approval by default.
- Mouse/keyboard automation is disabled by default and must be explicitly enabled in config.
- Screen streaming is disabled by default.
- Keep provider keys in `bridge/config.json`; never paste them into public source files or commit that file.

## Current capabilities

- Four sequential agents: Architect, Researcher, Builder, and Reviewer.
- Separate tabs/workspaces for each agent's output.
- Cloud AI provider selection with automatic fallback.
- Local file listing/reading/writing, approved app launching, restricted commands, window inspection, and optional UI automation.
- Optional low-rate live desktop preview.

This is a local-first controller, not an always-on cloud agent. It only works while your PC and the local server are running.
