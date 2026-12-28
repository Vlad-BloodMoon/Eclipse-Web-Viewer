import {ObjectStore,buildObjects} from './objects.mjs';
// The login panel is only available when served by the loopback gateway.
// No credentials are sent from or stored by the public Pages site.
export async function activateLive(core, callbacks) {
  if(location.hostname!=='127.0.0.1')return;
  let config;
  try {
    const response=await fetch('./api/config',{cache:'no-store'});
    if(!response.ok)return;
    config=await response.json();
    if(config.gateway!=='world-alpha-2')return;
  } catch{return;}
  const panel=document.querySelector('#live');
  const login=document.querySelector('#login');
  const logout=document.querySelector('#logout');
  const form=document.querySelector('#login-form');
  const password=document.querySelector('#password');
  const warning=document.querySelector('#http-warning');
  const consent=document.querySelector('#http-consent');
  const status=document.querySelector('#live-status');
  const connection=document.querySelector('#connection');
  const progress=document.querySelector('#terrain-progress');
  document.querySelector('#login-uri').textContent=config.loginUri;
  warning.hidden=!config.insecure;
  consent.required=config.insecure;
  panel.hidden=false;
  let session=null, polling=false, region='Waiting for simulator', drawn=false, dirty=false, lastBuild=0;
  let timer=0, objects=new ObjectStore(), objectDirty=false, lastObjects=0;
  const chatInput=document.querySelector('#chat-message'), chatSend=document.querySelector('#chat-send'), chatLog=document.querySelector('#chat-log'), chatState=document.querySelector('#chat-state'), bounds=document.querySelector('#bounds-visible');
  function chatLine(name,message){const line=document.createElement('p');line.textContent=name+': '+message;chatLog.append(line);while(chatLog.children.length>200)chatLog.firstElementChild.remove();chatLog.scrollTop=chatLog.scrollHeight;}
  bounds.addEventListener('change',()=>{objectDirty=true;});
  document.querySelector('#chat-form').addEventListener('submit',async e=>{e.preventDefault();if(!session||!chatInput.value.trim())return;const message=chatInput.value;chatSend.disabled=true;try{await request('chat',{method:'POST',headers:{...auth(),'Content-Type':'application/json'},body:JSON.stringify({message})});chatInput.value='';chatState.textContent='Sent to local gateway';}catch(e){chatState.textContent=e.message;}finally{chatSend.disabled=!session;}});
  const auth=()=>({'Authorization':'Bearer '+session.key});
  async function request(path,options={}) {
    const response=await fetch('./api/'+path,{cache:'no-store',...options});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'Gateway request failed.');
    return result;
  }
  function finish(message){
    clearTimeout(timer);
    session=null; polling=false; login.disabled=false; logout.disabled=true;
    form.querySelectorAll('input,select').forEach(e=>e.disabled=false);
    callbacks.setOfflineControls(true);
    connection.textContent='Offline'; status.textContent=message;chatInput.disabled=true;chatSend.disabled=true;chatState.textContent='Disconnected';document.querySelector('.mode').textContent='Offline';
  }
  async function poll(){
    if(!session || polling)return;
    const active=session;
    polling=true;
    try {
      const result=await request('events',{headers:auth()});
      if(session!==active)return;
      for(const event of result.events){
        if(event.type==='status')status.textContent=event.message;
        else if(event.type==='region'){
          region=event.name||'OpenSimulator region';
          connection.textContent='Simulator connected';document.querySelector('.mode').textContent=region;callbacks.setWater(active.width,active.height,event.water);chatInput.disabled=false;chatSend.disabled=false;chatState.textContent='Nearby chat · channel 0';
        } else if(event.type==='position'){callbacks.focusPosition(event.position,active.width,active.height);document.querySelector('#position').textContent=event.position.map(n=>n.toFixed(1)).join(', ');}
        else if(event.type==='chat'){chatLine(event.name,event.message);}
        else if(event.type==='objects'){if(objects.apply(event.messageId,Uint8Array.from(atob(event.data),c=>c.charCodeAt(0))))objectDirty=true;}
        else if(event.type==='terrain'){
          const bytes=Uint8Array.from(atob(event.data),c=>c.charCodeAt(0));
          const ptr=core.terrain_prepare_input(bytes.byteLength);
          if(!ptr)continue;
          new Uint8Array(core.memory.buffer,ptr,bytes.byteLength).set(bytes);
          if(core.live_terrain_push(event.layer))dirty=true;
        }
      }
      const received=core.live_terrain_received();
      progress.textContent=(100*received/(active.width*active.height)).toFixed(1)+'% of terrain samples'+(result.dropped?' · queue losses: '+result.dropped:'');
      if(dirty&&(performance.now()-lastBuild>1000||result.closed)){
        dirty=false;lastBuild=performance.now();
        if(core.live_terrain_rebuild()){callbacks.uploadScene(region,!drawn);drawn=true;callbacks.invalidate();}
      }
      if(objectDirty&&(performance.now()-lastObjects>750||result.closed)){objectDirty=false;lastObjects=performance.now();callbacks.uploadObjects(buildObjects(objects,active.width,active.height,{bounds:bounds.checked}));}
      if(result.closed){finish('Simulator session closed. Last scene remains visible.');return;}
    } catch(e){if(session===active)finish('Gateway connection ended: '+e.message);return;}
    finally{polling=false;}
    if(session===active)timer=setTimeout(poll,dirty?200:250);
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(session)return;
    const data={first:form.elements.first.value,last:form.elements.last.value,password:password.value,start:form.elements.start.value,allowInsecure:consent.checked};
    password.value='';
    login.disabled=true; form.querySelectorAll('input,select').forEach(e=>e.disabled=true);status.textContent='Logging in via local gateway…';
    callbacks.setOfflineControls(false);
    try {
      const result=await request('login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      session=result;
      if(!core.live_terrain_begin(result.width,result.height))throw Error('Unsupported region size.');
      objects=new ObjectStore();objectDirty=false;lastObjects=0;chatLog.replaceChildren();drawn=false;dirty=false;lastBuild=0;region='Waiting for simulator';
      callbacks.clearScene();
      connection.textContent='Connecting';progress.textContent='0% of terrain samples';logout.disabled=false;
      status.textContent='Grid accepted login. Waiting for simulator packets.';
      poll();
    } catch(e){if(session){try{await request('logout',{method:'POST',headers:auth()});}catch{}}finish(e.message);}
    finally{data.password='';}
  });
  logout.addEventListener('click',async()=>{
    if(!session)return;
    logout.disabled=true; status.textContent='Disconnecting…';
    try{await request('logout',{method:'POST',headers:auth()});}
    catch(e){finish(e.message);}
  });
  window.addEventListener('pagehide',()=>{
    if(session)fetch('./api/logout',{method:'POST',headers:auth(),keepalive:true}).catch(()=>{});
  });
}
