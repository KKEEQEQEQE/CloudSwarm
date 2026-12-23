# CloudSwarm

CloudSwarm is a cloud-orchestrated, multi-agent desktop workspace. The dashboard is hosted on GitHub Pages, the control plane runs on Cloudflare Workers + Durable Objects, and a small Windows bridge connects your PC over an outbound secure WebSocket.

## Architecture

- **Dashboard:** static HTML/CSS/JS on GitHub Pages.
- **Cloud control plane:** Cloudflare Worker + Durable Object for provider calls, live bridge status, command routing, and events.
- **Windows bridge:** Python process that connects outward to the Worker. It never opens an inbound port.
- **AI providers:** OpenRouter, NVIDIA NIM, Groq, and Google Gemini. Provider keys stay in Worker secrets.

GitHub Pages cannot run the persistent backend or control a PC. Deploy the Worker separately from this same repository.

## Quick start

### 1. Deploy the cloud backend

1. Create a free Cloudflare account and install Node.js.
2. From the repository root run:
   `npm install`
3. Create a random access token (at least 32 characters).
4. Run `npx wrangler secret put CLOUDSWARM_ACCESS_TOKEN` and paste the token.
5. Add any provider secrets you want:
   - `npx wrangler secret put OPENROUTER_API_KEY`
   - `npx wrangler secret put NVIDIA_API_KEY`
   - `npx wrangler secret put GROQ_API_KEY`
   - `npx wrangler secret put GEMINI_API_KEY`
6. Deploy with `npm run deploy`.
7. Copy the deployed Worker URL (for example, `https://cloudswarm-api.<your-subdomain>.workers.dev`).

Cloudflare may ask you to enable Workers and Durable Objects for your account. Check the current Cloudflare dashboard if plan limits or setup screens differ.

### 2. Publish the dashboard

The included GitHub Actions workflow deploys the static dashboard to GitHub Pages on pushes to `main`. In GitHub, open **Settings → Pages** and set the source to **GitHub Actions** if it is not already selected.

Dashboard URL: `https://KKEEQEQEQE.github.io/CloudSwarm/`

In the dashboard Settings panel, enter the Worker URL and the access token. They are kept in this browser's local storage. Do not share the token or commit it to the repository.

### 3. Start the Windows bridge

Use Python 3.11 or newer:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r bridge/requirements.txt
Copy-Item bridge/config.example.json bridge/config.json
```

Edit `bridge/config.json` with your Worker URL, the same access token, and a workspace folder. Then run:

```powershell
python bridge/bridge.py
```

Keep the bridge running while you want CloudSwarm to access your PC. It connects outbound and can be stopped at any time with Ctrl+C.

## Safety model

- The bridge only connects outbound; it does not expose an inbound PC port.
- File operations are restricted to the configured workspace.
- Shell, mouse/keyboard control, and app launching require local approval in the bridge terminal.\n- UI Automation can inspect accessible windows and controls; clicking controls and typing require explicit local approval and the opt-in input setting.\n- Live screen streaming is opt-in and can be enabled in `bridge/config.json` with `screen_stream_enabled: true`; it sends low-rate preview frames to connected dashboards.
- Only explicitly supported operations are accepted. This is not an unrestricted remote shell.
- Keep your access token private. Rotate it immediately if exposed.
- Use a dedicated workspace and avoid granting access to personal or sensitive folders.

## Current capabilities

- Multi-agent task planning and separate agent workspaces in the dashboard.
- Provider/model selection and server-side AI requests.
- Live bridge connection status and event log.
- Approved desktop actions: list/read/write workspace files, open approved apps, run a small safe command set, inspect accessible application windows, and optional UI automation/input.\n- Optional live desktop preview over the authenticated WebSocket (enable it locally in bridge config).
- One desktop-control channel prevents agents from issuing simultaneous actions.

## Development

```powershell
npm install
npm run dev
``

The Worker runs locally at the Wrangler development URL. Configure the dashboard API URL to that local URL for local testing.
