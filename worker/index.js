const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function bearer(request) {
  return (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
}

function cors(request, response) {
  const origin = request.headers.get("Origin") || "*";
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", origin);
  headers.set("vary", "Origin");
  headers.set("access-control-allow-methods", "GET,POST,OPTIONS");
  headers.set("access-control-allow-headers", "authorization,content-type");
  headers.set("access-control-max-age", "86400");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function hub(env) {
  return env.HUB.get(env.HUB.idFromName("primary"));
}

async function providerRequest(provider, model, messages, env) {
  const configs = {
    openrouter: { key: env.OPENROUTER_API_KEY, url: "https://openrouter.ai/api/v1/chat/completions", model: model || "openai/gpt-oss-20b" },
    nvidia: { key: env.NVIDIA_API_KEY, url: "https://integrate.api.nvidia.com/v1/chat/completions", model: model || "nvidia/nemotron-3-nano-30b-a3b" },
    groq: { key: env.GROQ_API_KEY, url: "https://api.groq.com/openai/v1/chat/completions", model: model || "llama-3.3-70b-versatile" },
    gemini: { key: env.GEMINI_API_KEY, url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: model || "gemini-2.5-flash" }
  };
  const config = configs[provider];
  if (!config) throw new Error("Unsupported provider.");
  if (!config.key) throw new Error("No API key configured for " + provider + ". Add its key as a Worker secret.");
  const response = await fetch(config.url, {
    method: "POST",
    headers: { authorization: "Bearer " + config.key, "content-type": "application/json" },
    body: JSON.stringify({ model: config.model, messages, temperature: 0.4, stream: false })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || payload.message || ("Provider returned HTTP " + response.status));
  return { text: payload.choices?.[0]?.message?.content || "The provider returned no text.", model: config.model, provider };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return cors(request, new Response(null, { status: 204 }));
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return cors(request, json({ ok: true, app: "CloudSwarm API", time: new Date().toISOString() }));
    const suppliedToken = url.pathname === "/connect" ? (url.searchParams.get("token") || "") : bearer(request);
    if (!env.CLOUDSWARM_ACCESS_TOKEN || suppliedToken !== env.CLOUDSWARM_ACCESS_TOKEN) {
      return cors(request, json({ error: "Unauthorized. Set the dashboard access token in Settings." }, 401));
    }

    const service = hub(env);
    let response;
    if (url.pathname === "/connect" || url.pathname === "/events") {
      const token = url.searchParams.get("token") || bearer(request);
      if (token !== env.CLOUDSWARM_ACCESS_TOKEN) return cors(request, json({ error: "Unauthorized" }, 401));
      const forwarded = new Request("https://hub.internal" + url.pathname + url.search, request);
      response = await service.fetch(forwarded);
    } else if (url.pathname === "/api/status" && request.method === "GET") {
      response = await service.fetch(new Request("https://hub.internal/status"));
    } else if (url.pathname === "/api/desktop/command" && request.method === "POST") {
      response = await service.fetch(new Request("https://hub.internal/command", request));
    } else if (url.pathname === "/api/chat" && request.method === "POST") {
      try {
        const body = await request.json();
        if (!Array.isArray(body.messages) || body.messages.length === 0) return cors(request, json({ error: "Messages are required." }, 400));
        const result = await providerRequest(body.provider || "openrouter", body.model, body.messages.slice(-30), env);
        response = json(result);
      } catch (error) {
        response = json({ error: error.message || "AI request failed." }, 400);
      }
    } else if (url.pathname === "/api/events" && request.method === "GET") {
      response = await service.fetch(new Request("https://hub.internal/events"));
    } else {
      response = json({ error: "Not found" }, 404);
    }
    if (response.status === 101) return response;
    return cors(request, response);
  }
};

export class CloudSwarmHub {
  constructor(state) {
    this.state = state;
    this.bridge = null;
    this.pending = new Map();
    this.events = [];
    this.lastSeen = null;
    this.sequence = 0;
  }

  log(type, message, details = {}) {
    const item = { id: ++this.sequence, type, message, details, time: new Date().toISOString() };
    this.events.push(item);
    if (this.events.length > 100) this.events.shift();
    return item;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/connect") {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket required", { status: 426 });
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();
      this.bridge = server;
      this.lastSeen = new Date().toISOString();
      this.log("success", "Windows bridge connected.");
      server.addEventListener("message", event => {
        this.lastSeen = new Date().toISOString();
        let data;
        try { data = JSON.parse(event.data); } catch { return; }
        if (data.type === "result" && this.pending.has(data.id)) {
          const pending = this.pending.get(data.id);
          this.pending.delete(data.id);
          pending.resolve(data);
        } else {
          this.log(data.type || "info", data.message || "Bridge event", data);
        }
      });
      server.addEventListener("close", () => {
        if (this.bridge === server) this.bridge = null;
        this.log("warning", "Windows bridge disconnected.");
      });
      server.addEventListener("error", () => {
        if (this.bridge === server) this.bridge = null;
      });
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/status") return json({ connected: !!this.bridge, lastSeen: this.lastSeen });
    if (url.pathname === "/events") return json({ events: this.events.slice(-60) });
    if (url.pathname === "/command" && request.method === "POST") {
      if (!this.bridge) return json({ error: "Windows bridge is offline." }, 503);
      const body = await request.json();
      const allowed = new Set(["list_files", "read_file", "write_file", "open_app", "safe_command", "screenshot", "mouse", "keyboard"]);
      if (!allowed.has(body.action)) return json({ error: "Unsupported desktop action." }, 400);
      const id = crypto.randomUUID();
      const result = await new Promise(resolve => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          resolve({ type: "result", id, ok: false, error: "Desktop action timed out." });
        }, 35000);
        this.pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); } });
        this.bridge.send(JSON.stringify({ type: "command", id, action: body.action, args: body.args || {} }));
      });
      this.log(result.ok ? "success" : "error", result.message || result.error || body.action + " completed.");
      return json(result, result.ok ? 200 : 400);
    }
    return json({ error: "Not found" }, 404);
  }
}
