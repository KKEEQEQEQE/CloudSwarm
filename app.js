const $=id=>document.getElementById(id);
const state={agents:[],events:[],settings:JSON.parse(localStorage.getItem("cloudswarm-settings")||"{}"),busy:false,activeAgent:0,live:null,projects:[],selectedProject:null};
const roles=[
{name:"Architect",description:"Breaks the task into a system plan, interfaces, and milestones.",instruction:"Create a complete implementation plan, architecture, interfaces, and milestones."},
{name:"Researcher",description:"Investigates technical options, APIs, dependencies, and assumptions.",instruction:"Analyze the task and the architect plan. Identify technical options, dependencies, API considerations, and assumptions. Be clear when live web research is unavailable."},
{name:"Builder",description:"Turns the plan into concrete code, files, and implementation steps.",instruction:"You are the execution agent. For requests involving the local computer, you MUST use desktop_command tools to perform the work. Do not say you cannot access the desktop: the desktop bridge is connected and tools are provided. Start by calling desktop_command with action open_app when an app must be launched, then inspect_windows or inspect_window, and continue with real actions. Never substitute a plan for execution. Report only actions confirmed by tool results."},
{name:"Reviewer",description:"Reviews the work for correctness, security, missing pieces, and test coverage.",instruction:"Independently verify the actual work using desktop_command tools when possible. Inspect the created files and application state. Do not merely review a written plan. Report concrete evidence and any failures."}
];
function cfg(){return state.settings;}
function base(){const value=cfg().url||"";const local=/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(value)?value:"http://127.0.0.1:8765";return local.replace(/\/$/,"");}
function api(path,options={}){return fetch(base()+path,{...options,headers:{"content-type":"application/json",...(options.headers||{})}}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.detail||d.error||"Request failed: "+r.status);return d;});}
function notify(message,error=false){$("settings-message").textContent=message;$("settings-message").style.color=error?"#ff8585":"var(--accent)";}
function setView(name){document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id==="view-"+name));document.querySelectorAll(".nav").forEach(v=>v.classList.toggle("active",v.dataset.view===name));$("page-title").textContent=name[0].toUpperCase()+name.slice(1);if(name==="projects")loadProjects();}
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
async function runTask(options={}){
 const task=(options.task||$("task-input").value).trim();if(!task||state.busy)return;
 const mode=options.mode||$("task-mode")?.value||"swarm";const selectedRole=options.agent||$("task-agent")?.value||"Builder";
 const projectId=options.projectId||$("task-project")?.value||null;const project=projectId?state.projects.find(p=>p.id===projectId):null;
 const historyItem={id:crypto.randomUUID(),task,mode,agent:mode==="single"?selectedRole:null,status:"working",started_at:Date.now(),outputs:[]};
 state.busy=true;$("run-task").disabled=true;$("run-task").textContent=mode==="single"?"Agent working…":"Agents working…";
 const selectedRoles=mode==="single"?roles.filter(r=>r.name===selectedRole):roles;
 if(mode==="single"&&selectedRoles.length!==1){state.busy=false;$("run-task").disabled=false;throw Error("Single-agent mode could not resolve the selected agent: "+selectedRole);}
 state.agents=selectedRoles.map(r=>({...r,status:"queued",output:""}));state.activeAgent=0;addEvent("info",mode==="single"?"Single-agent run: "+selectedRole+" only.":"Full swarm run: all four agents.");renderAgents();setView("agents");
 const provider=$("task-provider")?.value||cfg().provider||"auto";let previous="";
 try{
  for(let i=0;i<selectedRoles.length;i++){
   const agent=state.agents[i];agent.status="working";state.activeAgent=i;renderAgents();addEvent("info",agent.name+" started.");
   const context=i===0?"":"\n\nPrevious agent work:\n"+previous;
   const projectContext=project?"\n\nPROJECT WORKSPACE: "+project.folder+"\nAll files created or edited for this project must stay inside this project folder, relative to the configured workspace root.\nEarlier project history:\n"+(project.history||[]).slice(-8).map(x=>"Task: "+x.task+"\nMode: "+(x.mode==="single"?"Single agent: "+x.agent:"Full swarm")+"\nStatus: "+x.status+"\n"+(x.outputs||[]).map(o=>o.agent+": "+o.text).join("\n")).join("\n\n"):"";
   const prompt=agent.instruction+"\n\nUser request:\n"+task+context+projectContext+"\n\nYou are one agent in a collaborative team. Desktop tools are available through desktop_command. Use them to perform requested local work, not to describe steps for the user. Never claim success unless a tool result confirms it. If a tool fails, report the exact failure and continue only with safe alternatives.";
   try{
    const result=await api("/api/chat",{method:"POST",body:JSON.stringify({provider,model:cfg().model||undefined,enable_desktop_tools:agent.name==="Builder"||agent.name==="Reviewer",require_desktop_tool:agent.name==="Builder" && /open|launch|create|save|inspect|click|type|desktop|studio|blender|file/i.test(task),messages:[{role:"system",content:"You are "+agent.name+" in CloudSwarm, a collaborative multi-agent development team. Your role: "+agent.description+" The local Windows desktop bridge is connected. You have a desktop_command function tool. For local app/file/UI tasks, use it. Do not claim you lack desktop access or ask the user to perform actions. The tool executes on the user's Windows computer and returns the actual result."},{role:"user",content:prompt}]})});
    agent.output=result.text;agent.model=result.provider+" / "+result.model;agent.status="complete";previous+="\n\n### "+agent.name+"\n"+result.text;historyItem.outputs.push({agent:agent.name,text:result.text,provider:result.provider,model:result.model});addEvent("success",agent.name+" completed using "+result.provider+".");
   }catch(e){agent.status="error";agent.output=e.message;historyItem.outputs.push({agent:agent.name,text:e.message,error:true});previous+="\n\n### "+agent.name+" failed\n"+e.message;addEvent("error",agent.name+" failed: "+e.message);}
   renderAgents();
  }
  historyItem.status=state.agents.some(x=>x.status==="error")?"partial":"complete";historyItem.finished_at=Date.now();if(project){await saveProjectTask(project.id,historyItem);await loadProjects(project.id);}if($("task-input"))$("task-input").value="";addEvent("success","Task finished.");setView(project?"projects":"agents");
 }finally{state.busy=false;$("run-task").disabled=false;$("run-task").textContent="Run task ↗";}
}

async function loadProjects(selectId){
 try{const data=await api("/api/projects");state.projects=data.projects||[];if(selectId)state.selectedProject=selectId;else if(state.selectedProject&&!state.projects.some(p=>p.id===state.selectedProject))state.selectedProject=null;renderProjects();}
 catch(e){$("project-list").innerHTML='<div class="empty">'+escapeHtml(e.message)+'</div>';}
}
function renderProjects(){
 const taskProject=$("task-project");if(taskProject){const current=taskProject.value;taskProject.innerHTML='<option value="">Don\'t attach to a project</option>'+state.projects.map(p=>'<option value="'+escapeHtml(p.id)+'">'+escapeHtml(p.name)+'</option>').join("");if(state.projects.some(p=>p.id===current))taskProject.value=current;}
 $("project-list").innerHTML=state.projects.length?state.projects.map(p=>'<button class="project-row '+(p.id===state.selectedProject?'active':'')+'" data-project-id="'+escapeHtml(p.id)+'"><strong>'+escapeHtml(p.name)+'</strong><small>'+escapeHtml(p.folder)+' · '+(p.history||[]).length+' tasks</small></button>').join(""):'<div class="empty">No saved projects yet. Create one above.</div>';
 document.querySelectorAll("[data-project-id]").forEach(el=>el.onclick=()=>{state.selectedProject=el.dataset.projectId;renderProjects();renderProjectDetail();});
 renderProjectDetail();
}
function renderProjectDetail(){
 const p=state.projects.find(x=>x.id===state.selectedProject);
 if(!p){$("project-detail").innerHTML='<div class="empty">Select a project or create a new one.</div>';return;}
 const history=(p.history||[]).slice().reverse().map(h=>'<article class="history-item"><div><strong>'+escapeHtml(h.task)+'</strong><small>'+escapeHtml(h.mode==="single"?"Single agent: "+h.agent:"Full swarm")+' · '+escapeHtml(h.status||"saved")+'</small></div>'+(h.outputs||[]).map(o=>'<details><summary>'+escapeHtml(o.agent)+(o.error?' · error':'')+'</summary><pre>'+escapeHtml(o.text)+'</pre></details>').join("")+'</article>').join("");
 $("project-detail").innerHTML='<div class="project-title"><div><span class="eyebrow">SAVED PROJECT</span><h3>'+escapeHtml(p.name)+'</h3><small>Workspace folder: '+escapeHtml(p.folder)+'</small></div><span class="pill">'+(p.history||[]).length+' saved tasks</span></div><div class="project-history">'+(history||'<div class="empty">No tasks in this project yet. Start a conversation below.</div>')+'</div><div class="project-composer"><h3>Continue this project</h3><textarea id="project-task" placeholder="Send a new task or message. Previous project work is included as context..."></textarea><div class="task-options project-task-options"><label>Mode<select id="project-mode"><option value="swarm">Full swarm · all agents</option><option value="single">One agent · chat/task</option></select></label><label id="project-agent-wrap">Agent<select id="project-agent"><option>Builder</option><option>Architect</option><option>Researcher</option><option>Reviewer</option></select></label><button class="primary" id="project-run">Send ↗</button></div><p class="hint">New messages and agent responses are saved to this project on your PC. Agents are told to work inside its project folder.</p></div>';
 $("project-mode").onchange=()=>{$("project-agent").disabled=$("project-mode").value!=="single";$("project-agent-wrap").classList.toggle("muted-control",$("project-mode").value!=="single");};
 $("project-agent").disabled=true;$("project-agent-wrap").classList.add("muted-control");
 $("project-run").onclick=()=>runTask({task:$("project-task").value,mode:$("project-mode").value,agent:$("project-agent").value,projectId:p.id});
}
async function saveProjectTask(projectId,item){await api("/api/projects/"+encodeURIComponent(projectId)+"/history",{method:"POST",body:JSON.stringify({item})});}
$("create-project").onclick=async()=>{const name=$("project-name").value.trim();if(!name)return;try{const r=await api("/api/projects",{method:"POST",body:JSON.stringify({name})});$("project-name").value="";await loadProjects(r.project.id);addEvent("success","Created project "+r.project.name+".");}catch(e){$("project-list").innerHTML='<div class="empty">'+escapeHtml(e.message)+'</div>';}}
$("refresh-projects").onclick=()=>loadProjects();
$("task-mode").onchange=()=>{const single=$("task-mode").value==="single";$("task-agent").disabled=!single;$("task-agent-wrap").classList.toggle("muted-control",!single);$("run-task").textContent=single?"Start agent chat ↗":"Run swarm ↗";$("task-mode-hint").textContent=single?"Only the selected agent will respond and work.":"All four agents collaborate on this task.";};
$("task-mode").onchange();
$("run-task").onclick=()=>runTask({mode:$("task-mode").value,agent:$("task-agent").value});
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
loadSettings();renderAgents();renderEvents();refresh();connectLive();loadProjects();setInterval(refresh,15000);
