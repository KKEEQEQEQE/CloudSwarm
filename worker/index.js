const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:JSON_HEADERS});}
function bearer(request){const value=request.headers.get("authorization")||"";return value.toLowerCase().startsWith("bearer ")?value.slice(7):value;}
function cors(request,response){const origin=request.headers.get("Origin")||"*";const headers=new Headers(response.headers);headers.set("access-control-allow-origin",origin);headers.set("vary","Origin");headers.set("access-control-allow-methods","GET,POST,OPTIONS");headers.set("access-control-allow-headers","authorization,content-type");headers.set("access-control-max-age","86400");return new Response(response.body,{status:response.status,statusText:response.statusText,headers});}
function hub(env){return env.HUB.get(env.HUB.idFromName("primary"));}
const PROVIDERS={
 openrouter:{url:"https://openrouter.ai/api/v1/chat/completions",model:"openai/gpt-oss-20b",key:"OPENROUTER_API_KEY"},
 nvidia:{url:"https://integrate.api.nvidia.com/v1/chat/completions",model:"nvidia/nemotron-3-nano-30b-a3b",key:"NVIDIA_API_KEY"},
 groq:{url:"https://api.groq.com/openai/v1/chat/completions",model:"llama-3.3-70b-versatile",key:"GROQ_API_KEY"},
 gemini:{url:"https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",model:"gemini-2.5-flash",key:"GEMINI_API_KEY"}
};
async function providerRequest(provider,model,messages,env){
 const order=provider==="auto"?["nvidia","groq","openrouter","gemini"]:[provider];
 const errors=[];
 for(const name of order){
  try{
   const c=PROVIDERS[name];if(!c)throw new Error("Unsupported provider: "+name);
   const key=env[c.key];if(!key)throw new Error("No API key configured for "+name);
   const response=await fetch(c.url,{method:"POST",headers:{authorization:"Bearer "+key,"content-type":"application/json"},body:JSON.stringify({model:model||c.model,messages,temperature:0.35,max_tokens:1800,stream:false})});
   const payload=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(payload.error?.message||payload.message||("HTTP "+response.status));
   return {text:payload.choices?.[0]?.message?.content||"The provider returned no text.",model:model||c.model,provider:name};
  }catch(error){errors.push(name+": "+error.message);}
 }
 throw new Error("No provider succeeded. "+errors.join(" | "));
}
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(request.method==="OPTIONS")return cors(request,new Response(null,{status:204}));
  if(url.pathname==="/api/health")return cors(request,json({ok:true,app:"CloudSwarm API",time:new Date().toISOString()}));
  const isSocket=url.pathname==="/connect"||url.pathname==="/api/live";
  if(isSocket){
   const token=url.searchParams.get("token")||"";
   if(!env.CLOUDSWARM_ACCESS_TOKEN||token!==env.CLOUDSWARM_ACCESS_TOKEN)return cors(request,json({error:"Unauthorized live connection."},401));
   const target=url.pathname==="/connect"?"connect":"dashboard";
   return hub(env).fetch(new Request("https://hub.internal/"+target+url.search,request));
  }
  if(!env.CLOUDSWARM_ACCESS_TOKEN||bearer(request)!==env.CLOUDSWARM_ACCESS_TOKEN)return cors(request,json({error:"Unauthorized. Check the dashboard access token."},401));
  const service=hub(env);let response;
  if(url.pathname==="/api/status"&&request.method==="GET")response=await service.fetch(new Request("https://hub.internal/status"));
  else if(url.pathname==="/api/desktop/command"&&request.method==="POST")response=await service.fetch(new Request("https://hub.internal/command",request));
  else if(url.pathname==="/api/events"&&request.method==="GET")response=await service.fetch(new Request("https://hub.internal/events"));
  else if(url.pathname==="/api/chat"&&request.method==="POST"){
   try{const body=await request.json();if(!Array.isArray(body.messages)||!body.messages.length)return cors(request,json({error:"Messages are required."},400));if(body.messages.length>30)return cors(request,json({error:"Too many messages."},400));const result=await providerRequest(body.provider||"auto",body.model,body.messages,env);response=json(result);}catch(error){response=json({error:error.message||"AI request failed."},400);}
  }else response=json({error:"Not found"},404);
  return cors(request,response);
 }
};
export class CloudSwarmHub{
 constructor(state){this.state=state;this.bridge=null;this.pending=new Map();this.events=[];this.lastSeen=null;this.sequence=0;this.clients=new Set();}
 log(type,message,details={}){const item={id:++this.sequence,type,message,details,time:new Date().toISOString()};this.events.push(item);if(this.events.length>100)this.events.shift();this.broadcast({type:"event",event:item});return item;}
 broadcast(message){const payload=JSON.stringify(message);for(const socket of this.clients){try{socket.send(payload);}catch{this.clients.delete(socket);}}}
 async fetch(request){
  const url=new URL(request.url);
  if(url.pathname==="/dashboard"){
   if(request.headers.get("Upgrade")!=="websocket")return new Response("WebSocket required",{status:426});
   const pair=new WebSocketPair(),client=pair[0],server=pair[1];server.accept();this.clients.add(server);
   server.send(JSON.stringify({type:"snapshot",connected:!!this.bridge,lastSeen:this.lastSeen,events:this.events.slice(-60)}));
   server.addEventListener("close",()=>this.clients.delete(server));server.addEventListener("error",()=>this.clients.delete(server));
   return new Response(null,{status:101,webSocket:client});
  }
  if(url.pathname==="/connect"){
   if(request.headers.get("Upgrade")!=="websocket")return new Response("WebSocket required",{status:426});
   const pair=new WebSocketPair(),client=pair[0],server=pair[1];server.accept();this.bridge=server;this.lastSeen=new Date().toISOString();this.log("success","Windows bridge connected.");this.broadcast({type:"bridge_status",connected:true,lastSeen:this.lastSeen});
   server.addEventListener("message",event=>{this.lastSeen=new Date().toISOString();let data;try{data=JSON.parse(event.data);}catch{return;}if(data.type==="screen_frame"){this.broadcast(data);return;}if(data.type==="result"&&this.pending.has(data.id)){const p=this.pending.get(data.id);this.pending.delete(data.id);p.resolve(data);}else this.log(data.type||"info",data.message||"Bridge event",data);});
   server.addEventListener("close",()=>{if(this.bridge===server)this.bridge=null;this.log("warning","Windows bridge disconnected.");this.broadcast({type:"bridge_status",connected:false,lastSeen:this.lastSeen});});
   server.addEventListener("error",()=>{if(this.bridge===server)this.bridge=null;});
   return new Response(null,{status:101,webSocket:client});
  }
  if(url.pathname==="/status")return json({connected:!!this.bridge,lastSeen:this.lastSeen});
  if(url.pathname==="/events")return json({events:this.events.slice(-60)});
  if(url.pathname==="/command"&&request.method==="POST"){
   if(!this.bridge)return json({error:"Windows bridge is offline."},503);
   const body=await request.json();const allowed=new Set(["list_files","read_file","write_file","open_app","safe_command","screenshot","mouse","keyboard","inspect_windows","inspect_window","click_control","type_text"]);if(!allowed.has(body.action))return json({error:"Unsupported desktop action."},400);
   const id=crypto.randomUUID();const result=await new Promise(resolve=>{const timer=setTimeout(()=>{this.pending.delete(id);resolve({type:"result",id,ok:false,error:"Desktop action timed out."});},35000);this.pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);}});this.bridge.send(JSON.stringify({type:"command",id,action:body.action,args:body.args||{}}));});
   this.log(result.ok?"success":"error",result.message||result.error||body.action+" completed.");return json(result,result.ok?200:400);
  }
  return json({error:"Not found"},404);
 }
}