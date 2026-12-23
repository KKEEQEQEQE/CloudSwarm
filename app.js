const $=id=>document.getElementById(id);
const state={agents:[],events:[],settings:JSON.parse(localStorage.getItem("cloudswarm-settings")||"{}"),busy:false,activeAgent:0};
const roles=[
{name:"Architect",description:"Breaks the task into a system plan, interfaces, and milestones.",instruction:"Create a complete implementation plan, architecture, interfaces, and milestones."},
{name:"Researcher",description:"Investigates technical options, APIs, dependencies, and assumptions.",instruction:"Analyze the task and the architect plan. Identify technical options, dependencies, API considerations, and assumptions. Be clear when live web research is unavailable."},
{name:"Builder",description:"Turns the plan into concrete code, files, and implementation steps.",instruction:"Produce the concrete implementation: code where useful, file structure, configuration, and exact steps. Do not claim to have changed the user's computer."},
{name:"Reviewer",description:"Reviews the work for correctness, security, missing pieces, and test coverage.",instruction:"Independently review the plan and proposed implementation. Find bugs, security risks, missing requirements, and provide a test checklist."}
];
function cfg(){return state.settings;}
function api(path,options={}){const s=cfg();if(!s.url||!s.token)throw Error("Set the Worker URL and access token in Settings first.");return fetch(s.url.replace(/\/$/,"")+path,{...options,headers:{"content-type":"application/json",authorization:"Bearer "+s.token,...(options.headers||{})}}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||"Request failed: "+r.status);return d;});}
function notify(message,error=false){$("settings-message").textContent=message;$("settings-message").style.color=error?"#ff8585":"var(--accent)";}
function setView(name){document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id==="view-"+name));document.querySelectorAll(".nav").forEach(v=>v.classList.toggle("active",v.dataset.view===name));$("page-title").textContent=name[0].toUpperCase()+name.slice(1);}
document.querySelectorAll(".nav").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.view)));
document.querySelectorAll("[data-goto]").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.goto)));
$("new-task").onclick=()=>{setView("overview");$("task-input").focus();};
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function renderAgents(){
 const cards=state.agents.length?state.agents.map((a,i)=>'<article class="agent-card '+(i===state.activeAgent?'selected':'')+'" data-agent-index="'+i+'"><span class="agent-tag">'+escapeHtml(a.status.toUpperCase())+'</span><h4>'+escapeHtml(a.name)+'</h4><p>'+escapeHtml(a.description)+'</p><small class="agent-model">'+escapeHtml(a.model||"Waiting for model")+'</small></article>').join(""):'<div class="empty">Your agents will appear here when you start a task.</div>';
 $("agent-cards").innerHTML=cards;$("agents-full").innerHTML=cards;$("stat-agents").textContent=state.agents.filter(a=>a.status==="complete").length+"/"+state.agents.length;
 document.querySelectorAll("[data-agent-index]").forEach(el=>el.onclick=()=>{state.activeAgent=Number(el.dataset.agentIndex);renderAgents();renderAgentWorkspace();});
 renderAgentWorkspace();
}
function renderAgentWorkspace(){
 const tabs=state.agents.map((a,i)=>'<button class="agent-tab '+(i===state.activeAgent?'active':'')+'" data-agent-tab="'+i+'">'+escapeHtml(a.name)+'</button>').join("");
 const a=state.agents[state.activeAgent];
 $("agent-tabs").innerHTML=tabs||"";
 $("agent-workspace").innerHTML=a?'<div class="workspace-head"><div><span class="eyebrow">AGENT WORKSPACE</span><h3>'+escapeHtml(a.name)+'</h3><p>'+escapeHtml(a.description)+'</p></div><span class="agent-tag">'+escapeHtml(a.status.toUpperCase())+'</span></div><div class="workspace-output">'+(a.output?'<pre>'+escapeHtml(a.output)+'</pre>':'<div class="empty">Agent is waiting for its turn.</div>')+'</div>':'<div class="empty">Start a task to create individual agent workspaces.</div>';
 document.querySelectorAll("[data-agent-tab]").forEach(el=>el.onclick=()=>{state.activeAgent=Number(el.dataset.agentTab);renderAgents();});
}
function renderEvents(){const html=state.events.length?state.events.slice().reverse().map(e=>'<div class="event '+escapeHtml(e.type||"info")+'"><i class="event-dot"></i><div><strong>'+escapeHtml(e.message||e.type)+'</strong><small>'+new Date(e.time).toLocaleTimeString()+'</small></div></div>').join(""):'<div class="empty">No events yet.</div>';$("activity-preview").innerHTML=html;$("activity-full").innerHTML=html;$("stat-events").textContent=state.events.length;}
function addEvent(type,message,time){state.events.push({type,message,time:time||new Date().toISOString()});if(state.events.length>100)state.events.shift();renderEvents();}
function connectLive(){
 const s=cfg();if(!s.url||!s.token)return;
 if(state.live)state.live.close();
 const base=s.url.endsWith("/")?s.url.slice(0,-1):s.url;const socketBase=s.url.startsWith("https://")?"wss://"+base.slice(8):"ws://"+base.slice(7);const url=socketBase+"/api/live?token="+encodeURIComponent(s.token);
 try{state.live=new WebSocket(url);state.live.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.type==="snapshot"){if(m.events){state.events=m.events;renderEvents();} $("connection-dot").classList.toggle("on",!!m.connected);$("connection-label").textContent=m.connected?"Bridge connected":"Bridge offline";$("stat-bridge").textContent=m.connected?"Online":"Offline";}else if(m.type==="event"&&m.event){addEvent(m.event.type,m.event.message,m.event.time);}else if(m.type==="screen_frame"){const img=$("desktop-screen");img.src="data:image/jpeg;base64,"+m.data;img.classList.add("visible");$("screen-offline").style.display="none";}else if(m.type==="bridge_status"){$("connection-dot").classList.toggle("on",!!m.connected);$("connection-label").textContent=m.connected?"Bridge connected":"Bridge offline";$("stat-bridge").textContent=m.connected?"Online":"Offline";$("desktop-status").textContent=m.connected?"Connected":"Disconnected";}}catch{}};state.live.onclose=()=>{if(cfg().url)setTimeout(connectLive,4000);};}catch(e){console.warn("Live channel unavailable",e);}
}
async function refresh(){try{const [status,events]=await Promise.all([api("/api/status"),api("/api/events")]);$("connection-dot").classList.toggle("on",status.connected);$("connection-label").textContent=status.connected?"Bridge connected":"Bridge offline";$("stat-bridge").textContent=status.connected?"Online":"Offline";$("desktop-status").textContent=status.connected?"Connected":"Disconnected";$("bridge-seen").textContent=status.lastSeen?"Last seen "+new Date(status.lastSeen).toLocaleTimeString():"Waiting for connection";$("api-state").textContent="API connected";state.events=events.events||[];renderEvents();}catch(e){$("api-state").textContent="API unavailable";$("connection-dot").classList.remove("on");$("connection-label").textContent="Bridge offline";}}
async function runTask(){
 const task=$("task-input").value.trim();if(!task||state.busy)return;
 state.busy=true;$("run-task").disabled=true;$("run-task").textContent="Agents working…";
 state.agents=roles.map(r=>({...r,status:"queued",output:""}));state.activeAgent=0;renderAgents();setView("agents");
 const provider=$("task-provider").value||cfg().provider||"auto";let previous="";
 try{
  for(let i=0;i<roles.length;i++){
   const agent=state.agents[i];agent.status="working";state.activeAgent=i;renderAgents();addEvent("info",agent.name+" started.");
   const context=i===0?"": "\n\nPrevious agent work:\n"+previous;
   const prompt=agent.instruction+"\n\nUser request:\n"+task+context+"\n\nBe specific and produce useful work. You are one agent in a collaborative team. Clearly state assumptions. Never claim you performed local desktop actions; request approval for any such action.";
   try{
    const result=await api("/api/chat",{method:"POST",body:JSON.stringify({provider,model:cfg().model||undefined,messages:[{role:"system",content:"You are "+agent.name+" in CloudSwarm, a collaborative multi-agent development team. Your role: "+agent.description},{role:"user",content:prompt}]})});
    agent.output=result.text;agent.model=result.provider+" / "+result.model;agent.status="complete";previous+="\n\n### "+agent.name+"\n"+result.text;addEvent("success",agent.name+" completed using "+result.provider+".");
   }catch(e){agent.status="error";agent.output=e.message;previous+="\n\n### "+agent.name+" failed\n"+e.message;addEvent("error",agent.name+" failed: "+e.message);}
   renderAgents();
  }
  $("task-input").value="";addEvent("success","Swarm finished all agent turns.");setView("agents");
 }finally{state.busy=false;$("run-task").disabled=false;$("run-task").textContent="Run swarm ↗";}
}
$("run-task").onclick=runTask;
async function desktop(action,args={}){$("desktop-output").textContent="Waiting for Windows bridge…";try{const r=await api("/api/desktop/command",{method:"POST",body:JSON.stringify({action,args})});$("desktop-output").textContent=JSON.stringify(r,null,2);await refresh();}catch(e){$("desktop-output").textContent=e.message;}}
$("list-files").onclick=()=>desktop("list_files",{path:$("file-path").value});
$("open-app").onclick=()=>desktop("open_app",{app:$("app-name").value});
$("run-command").onclick=()=>desktop("safe_command",{command:$("safe-cmd").value});
$("inspect-windows").onclick=()=>desktop("inspect_windows",{});
$("inspect-window").onclick=()=>desktop("inspect_window",{title:$("window-title").value});
$("click-control").onclick=()=>desktop("click_control",{title:$("window-title").value,control:$("control-name").value});
$("type-text-button").onclick=()=>desktop("type_text",{text:$("type-text").value});
$("refresh-events").onclick=refresh;
function loadSettings(){$("api-url").value=cfg().url||"";$("access-token").value=cfg().token||"";$("default-provider").value=cfg().provider||"auto";$("task-provider").value=cfg().provider||"auto";$("stat-provider").textContent=cfg().provider||"Auto fallback";$("model-name").value=cfg().model||"";}
$("save-settings").onclick=()=>{state.settings={url:$("api-url").value.trim(),token:$("access-token").value.trim(),provider:$("default-provider").value,model:$("model-name").value.trim()};localStorage.setItem("cloudswarm-settings",JSON.stringify(state.settings));$("stat-provider").textContent=state.settings.provider;$("task-provider").value=state.settings.provider;notify("Settings saved in this browser.");refresh();connectLive();};
$("test-api").onclick=async()=>{try{const r=await api("/api/health");notify("Connected to "+r.app);}catch(e){notify(e.message,true);}};
loadSettings();renderAgents();renderEvents();refresh();connectLive();setInterval(refresh,5000);
