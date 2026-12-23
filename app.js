const $=id=>document.getElementById(id);
const state={agents:[],events:[],settings:JSON.parse(localStorage.getItem("cloudswarm-settings")||"{}"),busy:false,activeAgent:0,live:null};
const roles=[
{name:"Architect",description:"Breaks the task into a system plan, interfaces, and milestones.",instruction:"Create a complete implementation plan, architecture, interfaces, and milestones."},
{name:"Researcher",description:"Investigates technical options, APIs, dependencies, and assumptions.",instruction:"Analyze the task and the architect plan. Identify technical options, dependencies, API considerations, and assumptions. Be clear when live web research is unavailable."},
{name:"Builder",description:"Turns the plan into concrete code, files, and implementation steps.",instruction:"Implement the requested work using connected desktop tools when appropriate. Inspect before changing files or UI. Verify every action from its tool result and never claim an action succeeded unless it did."},
{name:"Reviewer",description:"Reviews the work for correctness, security, missing pieces, and test coverage.",instruction:"Independently review the plan and proposed implementation. Find bugs, security risks, missing requirements, and provide a test checklist."}
];
function cfg(){return state.settings;}
function base(){const value=cfg().url||"";const local=/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(value)?value:"http://127.0.0.1:8765";return local.replace(/\/$/,"");}
function api(path,options={}){return fetch(base()+path,{...options,headers:{"content-type":"application/json",...(options.headers||{})}}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.detail||d.error||"Request failed: "+r.status);return d;});}
function notify(message,error=false){$("settings-message").textContent=message;$("settings-message").style.color=error?"#ff8585":"var(--accent)";}
function setView(name){document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id==="view-"+name));document.querySelectorAll(".nav").forEach(v=>v.classList.toggle("active",v.dataset.view===name));$("page-title").textContent=name[0].toUpperCase()+name.slice(1);}
document.querySelectorAll(".nav").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.view)));
document.querySelectorAll("[data-goto]").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.goto)));
$("new-task").onclick=()=>{setView("overview");$("task-input").focus();};
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function renderAgents(){
 const cards=state.agents.length?state.agents.map((a,i)=>'<article class="agent-card '+(i===state.activeAgent?'selected':'')+'" data-agent-index="'+i+'"><span class="agent-tag">'+escapeHtml(a.status.toUpperCase())+'</span><h4>'+escapeHtml(a.name)+'</h4><p>'+escapeHtml(a.description)+'</p><small class="agent-model">'+escapeHtml(a.model||"Waiting for model")+'</small></article>').join(""):'<div class="empty">Your agents will appear here when you start a task.</div>';
 $("agent-cards").innerHTML=cards;if($("agents-full"))$("agents-full").innerHTML=cards;$("stat-agents").textContent=state.agents.filter(a=>a.status==="complete").length+"/"+state.agents.length;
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
function connectLive(){if(state.live)state.live.close();const socketUrl=base().replace(/^http/,"ws")+"/api/live";try{state.live=new WebSocket(socketUrl);state.live.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.type==="snapshot"){state.events=m.events||[];renderEvents();$("connection-dot").classList.add("on");$("connection-label").textContent="Local controller online";$("stat-bridge").textContent="Online";$("desktop-status").textContent="Connected";}else if(m.type==="event"&&m.event){addEvent(m.event.type,m.event.message,m.event.time);}else if(m.type==="screen_frame"){$("desktop-screen").src="data:image/jpeg;base64,"+m.data;$("desktop-screen").classList.add("visible");$("screen-offline").style.display="none";}}catch{}};state.live.onclose=()=>{ $("connection-dot").classList.remove("on");$("connection-label").textContent="Local controller offline";$("stat-bridge").textContent="Offline";setTimeout(connectLive,5000);};}catch(e){console.warn(e);}}
async function refresh(){try{await api("/api/status");$("connection-dot").classList.add("on");$("connection-label").textContent="Local controller online";$("stat-bridge").textContent="Online";$("desktop-status").textContent="Connected";$("api-state").textContent="Local API connected";const events=await api("/api/events");state.events=events.events||[];renderEvents();}catch(e){$("api-state").textContent="Start local server";$("connection-dot").classList.remove("on");$("connection-label").textContent="Local controller offline";$("stat-bridge").textContent="Offline";}}
async function runTask(){
 const task=$("task-input").value.trim();if(!task||state.busy)return;
 state.busy=true;$("run-task").disabled=true;$("run-task").textContent="Agents working…";
 state.agents=roles.map(r=>({...r,status:"queued",output:""}));state.activeAgent=0;renderAgents();setView("agents");
 const provider=$("task-provider").value||cfg().provider||"auto";let previous="";
 try{
  for(let i=0;i<roles.length;i++){
   const agent=state.agents[i];agent.status="working";state.activeAgent=i;renderAgents();addEvent("info",agent.name+" started.");
   const context=i===0?"":"\n\nPrevious agent work:\n"+previous;
   const prompt=agent.instruction+"\n\nUser request:\n"+task+context+"\n\nBe specific and produce useful work. You are one agent in a collaborative team. You can use desktop_command to inspect windows, open approved apps, and read/write files inside the configured workspace. Use tools for real work when requested. Verify results and never claim success unless the tool confirms it. Do not run unrelated actions.";
   try{
    const result=await api("/api/chat",{method:"POST",body:JSON.stringify({provider,model:cfg().model||undefined,enable_desktop_tools:true,messages:[{role:"system",content:"You are "+agent.name+" in CloudSwarm, a collaborative multi-agent development team. Your role: "+agent.description},{role:"user",content:prompt}]})});
    agent.output=result.text;agent.model=result.provider+" / "+result.model;agent.status="complete";previous+="\n\n### "+agent.name+"\n"+result.text;addEvent("success",agent.name+" completed using "+result.provider+".");
   }catch(e){agent.status="error";agent.output=e.message;previous+="\n\n### "+agent.name+" failed\n"+e.message;addEvent("error",agent.name+" failed: "+e.message);}
   renderAgents();
  }
  $("task-input").value="";addEvent("success","Swarm finished all agent turns.");setView("agents");
 }finally{state.busy=false;$("run-task").disabled=false;$("run-task").textContent="Run swarm ↗";}
}
$("run-task").onclick=runTask;
async function desktop(action,args={}){$("desktop-output").textContent="Waiting for local controller…";try{const r=await api("/api/desktop/command",{method:"POST",body:JSON.stringify({action,args})});$("desktop-output").textContent=JSON.stringify(r,null,2);await refresh();}catch(e){$("desktop-output").textContent=e.message;}}
$("list-files").onclick=()=>desktop("list_files",{path:$("file-path").value});
$("open-app").onclick=()=>desktop("open_app",{app:$("app-name").value});
$("run-command").onclick=()=>desktop("safe_command",{command:$("safe-cmd").value});
$("inspect-windows").onclick=()=>desktop("inspect_windows",{});
$("inspect-window").onclick=()=>desktop("inspect_window",{title:$("window-title").value});
$("click-control").onclick=()=>desktop("click_control",{title:$("window-title").value,control:$("control-name").value});
$("type-text-button").onclick=()=>desktop("type_text",{text:$("type-text").value});
$("refresh-events").onclick=refresh;
function loadSettings(){$("api-url").value=base();$("default-provider").value=cfg().provider||"auto";$("task-provider").value=cfg().provider||"auto";$("stat-provider").textContent=cfg().provider||"Auto fallback";$("model-name").value=cfg().model||"";}
$("save-settings").onclick=()=>{state.settings={url:$("api-url").value.trim()||"http://127.0.0.1:8765",provider:$("default-provider").value,model:$("model-name").value.trim()};localStorage.setItem("cloudswarm-settings",JSON.stringify(state.settings));$("stat-provider").textContent=state.settings.provider;$("task-provider").value=state.settings.provider;notify("Local connection settings saved.");refresh();connectLive();};
$("test-api").onclick=async()=>{try{const r=await api("/api/health");notify("Connected to "+r.app);}catch(e){notify(e.message,true);}};
loadSettings();renderAgents();renderEvents();refresh();connectLive();setInterval(refresh,15000);
