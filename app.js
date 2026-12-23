const $ = id => document.getElementById(id);
const state = { agents: [], events: [], settings: JSON.parse(localStorage.getItem("cloudswarm-settings") || "{}"), busy: false };
const roles = [
  ["Architect", "Breaks the task into a plan, interfaces, and milestones."],
  ["Builder", "Produces the implementation and concrete deliverables."],
  ["Researcher", "Checks assumptions, APIs, and technical options."],
  ["Reviewer", "Reviews output for correctness, gaps, and risks."]
];
function settings() { return state.settings; }
function api(path, options = {}) {
  const s = settings();
  if (!s.url || !s.token) throw new Error("Set the Worker URL and access token in Settings first.");
  return fetch(s.url.replace(/\/$/, "") + path, { ...options, headers: { "content-type": "application/json", authorization: "Bearer " + s.token, ...(options.headers || {}) } }).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Request failed: " + r.status); return d; });
}
function notify(message, error = false) { $("settings-message").textContent = message; $("settings-message").style.color = error ? "#ff8585" : "var(--accent)"; }
function setView(name) {
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + name));
  document.querySelectorAll(".nav").forEach(v => v.classList.toggle("active", v.dataset.view === name));
  $("page-title").textContent = name[0].toUpperCase() + name.slice(1);
}
document.querySelectorAll(".nav").forEach(b => b.addEventListener("click", () => setView(b.dataset.view)));
document.querySelectorAll("[data-goto]").forEach(b => b.addEventListener("click", () => setView(b.dataset.goto)));
$("new-task").onclick = () => { setView("overview"); $("task-input").focus(); };
function renderAgents() {
  const html = state.agents.length ? state.agents.map(a => `<article class="agent-card"><span class="agent-tag">${a.status.toUpperCase()}</span><h4>${escapeHtml(a.name)}</h4><p>${escapeHtml(a.description)}</p><pre>${escapeHtml(a.output || "Waiting for assignment...")}</pre></article>`).join("") : '<div class="empty">Your agents will appear here when you start a task.</div>';
  $("agent-cards").innerHTML = html; $("agents-full").innerHTML = html; $("stat-agents").textContent = state.agents.length;
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[c]); }
function renderEvents() {
  const html = state.events.length ? state.events.slice().reverse().map(e => `<div class="event ${escapeHtml(e.type || "info")}"><i class="event-dot"></i><div><strong>${escapeHtml(e.message || e.type)}</strong><small>${new Date(e.time).toLocaleTimeString()}</small></div></div>`).join("") : '<div class="empty">No events yet.</div>';
  $("activity-preview").innerHTML = html; $("activity-full").innerHTML = html; $("stat-events").textContent = state.events.length;
}
async function refresh() {
  try {
    const [status, events] = await Promise.all([api("/api/status"), api("/api/events")]);
    $("connection-dot").classList.toggle("on", status.connected); $("connection-label").textContent = status.connected ? "Bridge connected" : "Bridge offline";
    $("stat-bridge").textContent = status.connected ? "Online" : "Offline"; $("desktop-status").textContent = status.connected ? "Connected" : "Disconnected";
    $("bridge-seen").textContent = status.lastSeen ? "Last seen " + new Date(status.lastSeen).toLocaleTimeString() : "Waiting for connection";
    $("api-state").textContent = "API connected"; state.events = events.events || []; renderEvents();
  } catch (e) { $("api-state").textContent = "API unavailable"; $("connection-dot").classList.remove("on"); $("connection-label").textContent = "Bridge offline"; }
}
async function runTask() {
  const task = $("task-input").value.trim(); if (!task || state.busy) return;
  state.busy = true; $("run-task").disabled = true; $("run-task").textContent = "Planning...";
  state.agents = roles.map(([name, description]) => ({ name, description, status: "planning", output: "" })); renderAgents();
  const provider = $("task-provider").value || settings().provider || "openrouter";
  const messages = [{ role: "system", content: "You are the lead orchestrator for CloudSwarm. Produce a practical, safe implementation plan. Split work across Architect, Builder, Researcher, and Reviewer. Do not claim to have executed desktop actions. Be explicit about dependencies and verification." }, { role: "user", content: task }];
  try {
    const result = await api("/api/chat", { method: "POST", body: JSON.stringify({ provider, model: settings().model || undefined, messages }) });
    state.agents[0].status = "complete"; state.agents[0].output = result.text;
    state.agents[1].status = "ready"; state.agents[1].output = "Ready to implement the plan. Desktop operations can be requested from the Desktop tab.";
    state.agents[2].status = "ready"; state.agents[2].output = "Research is delegated based on the plan; connect a provider with web tools for live research.";
    state.agents[3].status = "ready"; state.agents[3].output = "Review checklist: verify assumptions, test changes, and inspect the final result.";
    state.events.unshift({ type: "success", message: "Task plan created using " + result.provider + " / " + result.model, time: new Date().toISOString() });
    renderAgents(); renderEvents(); setView("agents");
  } catch (e) { state.agents = []; renderAgents(); alert(e.message); }
  finally { state.busy = false; $("run-task").disabled = false; $("run-task").textContent = "Run swarm ↗"; }
}
$("run-task").onclick = runTask;
async function desktop(action, args = {}) {
  $("desktop-output").textContent = "Waiting for Windows bridge...";
  try { const r = await api("/api/desktop/command", { method: "POST", body: JSON.stringify({ action, args }) }); $("desktop-output").textContent = JSON.stringify(r, null, 2); await refresh(); }
  catch (e) { $("desktop-output").textContent = e.message; }
}
$("list-files").onclick = () => desktop("list_files", { path: $("file-path").value });
$("open-app").onclick = () => desktop("open_app", { app: $("app-name").value });
$("run-command").onclick = () => desktop("safe_command", { command: $("safe-cmd").value });
$("refresh-events").onclick = refresh;
function loadSettings() {
  $("api-url").value = settings().url || ""; $("access-token").value = settings().token || "";
  $("default-provider").value = settings().provider || "openrouter"; $("task-provider").value = settings().provider || "openrouter"; $("stat-provider").textContent = settings().provider || "OpenRouter"; $("model-name").value = settings().model || "";
}
$("save-settings").onclick = () => {
  state.settings = { url: $("api-url").value.trim(), token: $("access-token").value.trim(), provider: $("default-provider").value, model: $("model-name").value.trim() };
  localStorage.setItem("cloudswarm-settings", JSON.stringify(state.settings)); $("stat-provider").textContent = state.settings.provider; $("task-provider").value = state.settings.provider; notify("Settings saved in this browser."); refresh();
};
$("test-api").onclick = async () => { try { const r = await api("/api/health"); notify("Connected to " + r.app); } catch (e) { notify(e.message, true); } };
loadSettings(); renderAgents(); renderEvents(); refresh(); setInterval(refresh, 5000);
