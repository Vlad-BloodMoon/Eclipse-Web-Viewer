import {AgentPoseReader} from './objects.mjs';
import {movementIntent,controlFrame} from './navigation.mjs';
import {clearAssetCache} from './asset-cache.mjs';
import {environmentAssets} from './environment.mjs';
import {AssetLoader} from './assets.mjs';
import {loadGridWelcome} from './grid-welcome.mjs';
// Login only for an explicitly advertised same-origin HTTPS relay or loopback.
export function relayCompatible(config,local=false){return config?.gateway==='world-alpha-23'&&(local||(config.publicRelay&&config.rawTextures&&!config.insecure));}
export function parseAvatarName(value){
  const parts=String(value??'').trim().split(/\s+/);
  const first=parts.shift()??'',last=parts.join(' ');
  if(!first||!last||first.length>64||last.length>64)throw Error('Enter your first and last avatar name.');
  return {first,last};
}
// A valid LLSD LOD can contain explicit NoGeometry material slots (null).
// Transfer only real faces; preserve their indices, without copying buffers.
export function deliverGeometry(worker,kind,id,value){
  if(!worker)return;
  if(kind==='mesh'){
    const transfer=new Set();
    if(value)for(const level of [value,...(value.alternatives??[])])for(const f of level.faces){
      if(!f)continue;
      for(const a of [f.positions,f.uv,f.indices,f.normals])if(a)transfer.add(a.buffer);
    }
    worker.postMessage({type:'mesh',id,mesh:value},[...transfer]);
  }else if(kind==='sculpt')worker.postMessage({type:'sculpt',id,sculpt:value},value?[value.pixels.buffer]:[]);
}
export async function activateLive(core, callbacks) {
  const local=location.hostname==='127.0.0.1';
  if(!local&&location.protocol!=='https:')return;
  let config;
  try {
    const response=await fetch('./api/config',{cache:'no-store'});
    if(!response.ok)return;
    config=await response.json();
    if(!relayCompatible(config,local))return;
  } catch{return;}
  const panel=document.querySelector('#live');
  const login=document.querySelector('#login');
  const logout=document.querySelector('#logout');
  const form=document.querySelector('#login-form');
  const password=document.querySelector('#password');
  const startSelect=document.querySelector('#start'),startRegion=document.querySelector('#start-region');startSelect.addEventListener('change',()=>{document.querySelector('#start-region-group').hidden=startSelect.value!=='region';startRegion.required=startSelect.value==='region';});
  const warning=document.querySelector('#http-warning');
  const consent=document.querySelector('#http-consent');
  const status=document.querySelector('#live-status');
  const connection=document.querySelector('#connection');
  const progress=document.querySelector('#terrain-progress');
  document.querySelector('#login-uri').textContent='Configured grid';
  warning.hidden=!config.insecure;
  consent.required=config.insecure;
  panel.hidden=false;
  void loadGridWelcome();
  const cacheSetting=document.querySelector('#device-cache'),cacheClear=document.querySelector('#clear-device-cache');
  document.querySelector('#device-cache-settings').hidden=!config.rawTextures;
  if(config.rawTextures){try{cacheSetting.checked=localStorage.getItem('eclipse.asset-cache')!=='off';}catch{}
    cacheSetting.addEventListener('change',()=>{try{localStorage.setItem('eclipse.asset-cache',cacheSetting.checked?'on':'off');}catch{}});
    cacheClear.addEventListener('click',async()=>{try{await clearAssetCache();status.textContent='Device asset cache cleared.';}catch(e){status.textContent=e.message;}});
  }
  const loginLayer=document.querySelector('#login-layer'),openLogin=document.querySelector('#open-login'),toolbarLogout=document.querySelector('#toolbar-logout');
  loginLayer.hidden=false;openLogin.hidden=false;openLogin.addEventListener('click',()=>{loginLayer.hidden=false;});document.querySelector('#dismiss-login').addEventListener('click',()=>{loginLayer.hidden=true;});toolbarLogout.addEventListener('click',()=>logout.click());
  let session=null, polling=false, region='Waiting for simulator', drawn=false, dirty=false, lastBuild=0;
  let loader=null,terrainInfo=null,capsState='Waiting for CAPS',lastView=null,lastSentView=null,viewSending=false,lastViewAttempt=0,buildMs=0;
  let lastDiagnostics=0,lastUpgradeCheck=0;
  const neighborMeta=new Map();let neighborWorker=null,neighborBusy=false,neighborGeneration=0,lastNeighborBuild=0;
  let timer=0, worker=null, workerBusy=false,earlyDemandReceived=false, receivedObjects=0, uploadMs=0, objectDirty=false, lastObjects=0, pos=null, name='', arrived=false, ownPosition=null;
  let controlTimer=0, serial=0, lastFlags=0, flags=0, sending=false, heading=0,lastHeading=0,lastTurn=performance.now();const keys=new Map();let poseReader=null,running=false,flying=false,lastRunning=false,lastFlying=false;
  const runButton=document.querySelector('#run-toggle'),flyButton=document.querySelector('#fly-toggle');
  function modeUI(){runButton?.setAttribute('aria-pressed',String(running));flyButton?.setAttribute('aria-pressed',String(flying));}
  function toggleMode(mode){if(!arrived)return;if(mode==='run')running=!running;else flying=!flying;modeUI();sendControls();}
  runButton?.addEventListener('click',()=>toggleMode('run'));flyButton?.addEventListener('click',()=>toggleMode('fly'));
  function updateFlags(){flags=[...keys.values()].reduce((a,b)=>a|b,0);if(flags)callbacks.recenterOnMovement?.();sendControls();}
  async function sendControls(){
    if(!session||!arrived||sending)return;
    const now=performance.now(),dt=(now-lastTurn)/1000;lastTurn=now;
    const frame=controlFrame(callbacks.heading(),flags,flags&192?Math.max(.035,dt):dt);
    if(flags&192)callbacks.turnAvatar(frame.heading);
    heading=frame.heading;const sent=frame.flags;
    if(!sent&&!lastFlags&&Math.abs(heading-lastHeading)<1e-5&&running===lastRunning&&flying===lastFlying)return;
    const active=session,sentHeading=heading,sentRun=running,sentFly=flying;sending=true;
    try{await request('controls',{method:'POST',headers:{...auth(),'Content-Type':'application/json'},body:JSON.stringify({flags:sent,heading:sentHeading,serial:++serial,run:sentRun,fly:sentFly})});
      if(session===active){lastFlags=sent;lastHeading=sentHeading;lastRunning=sentRun;lastFlying=sentFly;}}
    catch{if(session===active){keys.clear();flags=lastFlags=0;}}
    finally{sending=false;if(session===active&&((flags&63)!==sent||running!==sentRun||flying!==sentFly))setTimeout(sendControls,0);}
  }
  function stopControls(){keys.clear();flags=0;sendControls();}
  controlTimer=setInterval(sendControls,80);
  document.addEventListener('keydown',e=>{const key=e.key.toLowerCase(),intent=movementIntent(key,e.shiftKey);if(arrived&&loginLayer.hidden&&!e.repeat&&!e.altKey&&!e.metaKey&&!/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)&&((key==='r'&&e.ctrlKey)||(key==='home'&&!e.ctrlKey))){e.preventDefault();toggleMode(key==='r'?'run':'fly');return;}if(!arrived||!intent||e.ctrlKey||e.altKey||e.metaKey||/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)||!loginLayer.hidden)return;e.preventDefault();if(!keys.has('key-'+key)){keys.set('key-'+key,intent);updateFlags();}});
  document.addEventListener('keyup',e=>{if(keys.delete('key-'+e.key.toLowerCase()))updateFlags();});
  for(const b of document.querySelectorAll('[data-move]')){const k='button:'+b.dataset.move;b.addEventListener('pointerdown',e=>{if(!arrived)return;e.preventDefault();b.setPointerCapture(e.pointerId);keys.set(k,Number(b.dataset.move));updateFlags();});for(const type of ['pointerup','pointercancel','lostpointercapture'])b.addEventListener(type,()=>{keys.delete(k);updateFlags();});}
  window.addEventListener('blur',stopControls);document.addEventListener('visibilitychange',()=>{if(document.hidden)stopControls();});
  const chatInput=document.querySelector('#chat-message'), chatSend=document.querySelector('#chat-send'), chatLog=document.querySelector('#chat-log'), chatState=document.querySelector('#chat-state'), bounds=document.querySelector('#bounds-visible');
  function chatLine(name,message){const line=document.createElement('p');line.textContent=name+': '+message;chatLog.append(line);while(chatLog.children.length>200)chatLog.firstElementChild.remove();chatLog.scrollTop=chatLog.scrollHeight;}
  bounds.addEventListener('change',()=>{objectDirty=true;});document.querySelector('#geometry-quality').addEventListener('change',()=>{objectDirty=true;});document.querySelector('#avatar-markers').addEventListener('change',()=>{objectDirty=true;});
  document.querySelector('#chat-form').addEventListener('submit',async e=>{e.preventDefault();if(!session||!chatInput.value.trim())return;const message=chatInput.value;chatSend.disabled=true;try{await request('chat',{method:'POST',headers:{...auth(),'Content-Type':'application/json'},body:JSON.stringify({message})});chatInput.value='';chatState.textContent='Sent to grid';}catch(e){chatState.textContent=e.message;}finally{chatSend.disabled=!session;}});
  const auth=()=>({'Authorization':'Bearer '+session.key});
  async function request(path,options={}) {
    const response=await fetch('./api/'+path,{cache:'no-store',...options});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'Gateway request failed.');
    return result;
  }
  let regionEnvironment=null,regionEnvironmentStart=0,lastEnvRequest=0;
  document.querySelector('#environment-mode').addEventListener('change',()=>{requestEnvironmentAssets();objectDirty=true;});
  function requestEnvironmentAssets(){
    if(!loader?.ready)return;
    for(const {kind,id} of environmentAssets(callbacks.environmentSettings(),0,pos?.[2]??0))loader.request(kind,id,-9000);
  }
  function finish(message){
    poseReader=null;running=flying=lastRunning=lastFlying=false;modeUI();
    clearTimeout(timer);regionEnvironment=null;callbacks.setEnvironment(null);callbacks.setDefaultEnvironment(null);
    neighborWorker?.terminate();neighborWorker=null;neighborMeta.clear();neighborBusy=false;
    loader?.stop();loader=null;worker?.terminate();worker=null;workerBusy=false;arrived=false;keys.clear();flags=lastFlags=0;session=null; polling=false; login.disabled=false; logout.disabled=true;
    form.querySelectorAll('input,select').forEach(e=>e.disabled=false);
    callbacks.setOfflineControls(true);
    connection.textContent='Offline';document.querySelector('#region-discovery').textContent='Offline'; status.textContent=message;chatInput.disabled=true;chatSend.disabled=true;chatState.textContent='Disconnected';document.querySelector('.mode').textContent='Offline';callbacks.workspace.connection(false);loginLayer.hidden=false;
  }
  function startSceneWorker(active){
    worker?.terminate();workerBusy=false;receivedObjects=0;uploadMs=0;
    const instance=new Worker(new URL('./scene-worker.mjs',import.meta.url),{type:'module'});
    worker=instance;
    neighborWorker?.terminate();neighborMeta.clear();neighborBusy=false;lastNeighborBuild=0;
    const terrainWorker=new Worker(new URL('./neighbor-terrain-worker.mjs',import.meta.url),{type:'module'});
    neighborWorker=terrainWorker;
    terrainWorker.onmessage=({data})=>{
      if(session!==active||neighborWorker!==terrainWorker)return;
      neighborBusy=false;
      if(data.type==='error'){document.querySelector('#region-discovery').textContent='Neighbor terrain decoder: '+data.message;return;}
      if(data.type!=='terrain')return;
      for(const tile of data.tiles){const metadata=neighborMeta.get(tile.regionKey);if(metadata?.generation===tile.generation)callbacks.uploadNeighborTerrain?.(tile,metadata);}
    };
    terrainWorker.onerror=()=>{if(neighborWorker===terrainWorker){terrainWorker.terminate();neighborWorker=null;neighborBusy=false;}};
    instance.onmessage=({data})=>{
      if(session!==active||worker!==instance)return;
      if(data.type==='demand'){
        earlyDemandReceived=!!loader?.ready;
        if(loader?.ready){
          loader.beginFrame();requestEnvironmentAssets();
          for(const id of terrainInfo?.textures??[])loader.request('texture',id,-10000);
          for(const meta of neighborMeta.values())for(const id of meta.terrain?.textures??[])loader.request('texture',id,128,meta.regionKey);
          for(const {kind,id,priority,region} of data.requests)loader.request(kind,id,priority,region);
          loader.setUpgradeCandidates(callbacks.setTextureDemand([...loader.desired.values()].filter(a=>a.kind==='texture'||a.kind==='data')));
          loader.endFrame();
        }
        return;
      }
      workerBusy=false;
      if(data.type==='error'){status.textContent='Scene worker error: '+data.message;return;}
      receivedObjects=data.received;
      if(data.type!=='scene')return;
      buildMs=data.buildMs;
      const own=data.items.find(o=>o.uuid===active.agent&&o.pcode===47);
      if(own&&(!poseReader?.position||poseReader.parent))acceptPose(own.pos,active);
      callbacks.workspace.updateWorld({items:data.items,width:active.width,height:active.height,pos,agent:active.agent,region});
      if(!earlyDemandReceived)loader?.beginFrame();earlyDemandReceived=false;requestEnvironmentAssets();for(const id of terrainInfo?.textures??[])loader?.request('texture',id,-10000);
      for(const meta of neighborMeta.values())for(const id of meta.terrain?.textures??[])loader?.request('texture',id,128,meta.regionKey);
      for(const {kind,id,priority,region} of data.requests)loader?.request(kind,id,priority,region);
      if(loader)loader.setUpgradeCandidates(callbacks.setTextureDemand([...loader.desired.values()].filter(a=>a.kind==='texture'||a.kind==='data')));
      loader?.endFrame();
      const geometryAudit=loader?.reconcileGeometry(data.result.missingMeshIds,data.result.missingSculptIds);
      const audit=document.querySelector("#geometry-audit");if(audit)audit.textContent=geometryAudit?Object.entries(geometryAudit).filter(([,v])=>v).map(([k,v])=>k+" "+v).join(" · ")||"All requested geometry synchronized":"Waiting for geometry";
      const start=performance.now();callbacks.uploadObjects(data.result);uploadMs=Math.round(performance.now()-start);
    };
    instance.onerror=()=>{if(worker===instance){instance.terminate();worker=null;workerBusy=false;status.textContent='Scene worker failed. Reconnect to retry.';}};
  }
  function acceptPose(position,active){
    if(!arrived||!position)return;pos=position;
    if(!ownPosition||position.some((v,i)=>Math.abs(v-ownPosition[i])>.005)){document.querySelector('#position').textContent=pos.map(n=>n.toFixed(1)).join(', ');callbacks.trackPosition(pos,active.width,active.height,!!flags||!!lastFlags);ownPosition=[...pos];}
  }
  async function poll(){
    if(!session || polling)return;
    const active=session;
    polling=true;let resultBacklog=0;
    try {
      const result=await request('events',{headers:auth()});resultBacklog=result.backlog??0;
      if(session!==active)return;
      const discovery=document.querySelector('#region-discovery'),neighbors=result.regionDiscovery;
      if(discovery)discovery.textContent=neighbors?('Event queue: '+neighbors.state+' · '+neighbors.announced+' announced · '+neighbors.correlated+' matched · '+(neighbors.ready??0)+' child circuits ready / '+(neighbors.active??0)+' active · '+(neighbors.neighborTerrainPackets??0)+' neighbor terrain packets · '+(neighbors.neighborObjectPackets??0)+' neighbor object packets · '+neighbors.rejected+' rejected · '+neighbors.transitions+' transition notices'):'Not reported by this relay';
      const objectEvents=[],terrainEvents=[];
      for(const event of result.events){
        if(event.type==='status')status.textContent=event.message;
        else if(event.type==='region'){
          region=event.name||'OpenSimulator region';
          connection.textContent='Simulator connected';document.querySelector('.mode').textContent=region;callbacks.workspace.connection(true,region,name);loginLayer.hidden=true;callbacks.setWater(active.width,active.height,event.water);terrainInfo=event.terrain;callbacks.setTerrainTextures(terrainInfo,active.width,active.height);if(loader?.ready)for(const id of terrainInfo?.textures??[])loader.request('texture',id,-10000);chatInput.disabled=false;chatSend.disabled=false;chatState.textContent='Nearby chat · channel 0';
        } else if(event.type==='region-water'){callbacks.setWater(active.width,active.height,event.water);}
        else if(event.type==='caps'){capsState=event.ready?'CAPS ready: '+(event.names.join(', ')||'no asset services advertised'):event.message;document.querySelector('#asset-status').textContent=capsState;if(!event.ready)document.querySelector('#object-summary').textContent='CAPS unavailable — see World info';if(event.ready&&loader){loader.ready=true;for(const id of terrainInfo?.textures??[])loader.request('texture',id,-10000);objectDirty=true;}}
        else if(event.type==='default-environment'){callbacks.setDefaultEnvironment(event.settings);requestEnvironmentAssets();objectDirty=true;}
        else if(event.type==='environment'){regionEnvironment=event.settings;regionEnvironmentStart=performance.now();callbacks.setEnvironment(event.settings);requestEnvironmentAssets();objectDirty=true;}
        else if(event.type==='position'){arrived=true;pos=event.position;callbacks.focusPosition(pos,active.width,active.height,event.heading);heading=lastHeading=callbacks.heading();lastTurn=performance.now();document.querySelector('#position').textContent=pos.map(n=>n.toFixed(1)).join(', ');}
        else if(event.type==='chat'){chatLine(event.name,event.message);}
        else if(event.type==='objects'||event.type==='neighbor-objects'){objectEvents.push(event);if(event.type==='objects'&&poseReader&&[12,15,16].includes(event.messageId)){const position=poseReader.apply(event.messageId,Uint8Array.from(atob(event.data),c=>c.charCodeAt(0)));if(position)acceptPose(position,active);}}
        else if(event.type==='neighbor-region'){
          const meta={...event,generation:++neighborGeneration};neighborMeta.set(event.regionKey,meta);callbacks.setNeighborWater?.(event.regionKey,meta);
          objectEvents.push(event);terrainEvents.push(meta);objectDirty=true;
        }else if(event.type==='neighbor-water'){
          const meta=neighborMeta.get(event.regionKey);if(meta){meta.water=event.water;callbacks.setNeighborWater?.(event.regionKey,meta);}
        }else if(event.type==='neighbor-terrain'){
          const meta=neighborMeta.get(event.regionKey);if(meta)terrainEvents.push({...event,generation:meta.generation});
        }else if(event.type==='neighbor-remove'){
          const meta=neighborMeta.get(event.regionKey);
          if(meta){terrainEvents.push({...event,generation:meta.generation});neighborMeta.delete(event.regionKey);}
          objectEvents.push(event);callbacks.removeNeighborTerrain?.(event.regionKey);callbacks.removeNeighborWater?.(event.regionKey);objectDirty=true;
        }
        else if(event.type==='terrain'){
          const bytes=Uint8Array.from(atob(event.data),c=>c.charCodeAt(0));
          const ptr=core.terrain_prepare_input(bytes.byteLength);
          if(!ptr)continue;
          new Uint8Array(core.memory.buffer,ptr,bytes.byteLength).set(bytes);
          if(core.live_terrain_push(event.layer))dirty=true;
        }
      }
      if(objectEvents.length)worker?.postMessage({type:"packets",events:objectEvents});
      if(terrainEvents.length)neighborWorker?.postMessage({type:"packets",events:terrainEvents});
      const received=core.live_terrain_received();
      progress.textContent=(100*received/(active.width*active.height)).toFixed(1)+'% of terrain samples'+(result.dropped?' · queue losses: '+result.dropped:'');
      if(dirty&&(performance.now()-lastBuild>1000||result.closed)){
        dirty=false;lastBuild=performance.now();
        if(core.live_terrain_rebuild()){callbacks.uploadScene(region,!drawn);drawn=true;callbacks.invalidate();}
      }
      document.querySelector('#terrain-progress-view').textContent=progress.textContent;
      const view=arrived?callbacks.viewState(active.width,active.height):null;
      if(view&&(!lastView||view.firstPerson!==lastView.firstPerson||view.far!==lastView.far||Math.hypot(...view.eye.map((x,i)=>x-lastView.eye[i]))>2||view.at.reduce((sum,x,i)=>sum+x*lastView.at[i],0)<.985)){
        lastView=view;objectDirty=true;
      }
      if(view&&!viewSending&&(performance.now()-lastViewAttempt>1000)&&(!lastSentView||lastSentView!==lastView||performance.now()-lastViewAttempt>5000)){
        const sent=lastView;viewSending=true;lastViewAttempt=performance.now();
        request('view',{method:'POST',headers:{...auth(),'Content-Type':'application/json'},body:JSON.stringify(sent)}).then(()=>{if(session===active)lastSentView=sent;}).catch(()=>{}).finally(()=>{if(session===active)viewSending=false;});
      }
      if(neighborWorker&&!neighborBusy&&view&&neighborMeta.size&&performance.now()-lastNeighborBuild>750){
        lastNeighborBuild=performance.now();neighborBusy=true;neighborWorker.postMessage({type:'build',width:active.width,height:active.height,view});
      }
      // Start presenting newly arrived geometry early; back off when a build
      // itself is costly rather than hard-waiting 750 ms after every batch.
      const loading=loader&&(loader.active||loader.queue.size||loader.pending.size);
      const sceneInterval=loading?Math.max(160,Math.min(1500,2*(buildMs+uploadMs))):750;
      if(worker&&!workerBusy&&arrived&&(performance.now()-lastObjects>sceneInterval||result.closed)){
        const force=objectDirty;objectDirty=false;lastObjects=performance.now();workerBusy=true;
        worker.postMessage({type:'build',force,earlyDemand:true,options:{width:active.width,height:active.height,bounds:bounds.checked,markers:document.querySelector('#avatar-markers').checked,agent:active.agent,position:pos,view:{...view,separateOwnMarker:true},limit:Number(document.querySelector('#geometry-quality').value)}});
      }
      if(loader&&performance.now()-lastDiagnostics>500){
        lastDiagnostics=performance.now();
        if(lastDiagnostics-lastUpgradeCheck>1500){lastUpgradeCheck=lastDiagnostics;loader.setUpgradeCandidates(callbacks.setTextureDemand([...loader.desired.values()].filter(a=>a.kind==='texture'||a.kind==='data')));}
        if(performance.now()-lastEnvRequest>2000){lastEnvRequest=performance.now();requestEnvironmentAssets();}
        const m=result.assetMetrics??{},ts=callbacks.textureStats();
        document.querySelector('#texture-status').textContent=ts.resident+' resident · '+ts.missing+'/'+ts.required+' required texture IDs missing · '+ts.reduced+' reduced resolution · '+(ts.bytes/1048576).toFixed(1)+' / '+(ts.budget/1048576)+' MiB incl. mipmaps · '+ts.evictions+' evicted · '+ts.fps+' FPS (observed frames)';
        document.querySelector('#asset-status').textContent=capsState+' · '+[...loader.textures.values()].filter(Boolean).length+' textures · '+[...loader.meshes.values()].filter(Boolean).length+' mesh assets · '+[...loader.sculpts.values()].filter(Boolean).length+' sculpt maps · '+loader.pending.size+' pending ('+[...loader.desired.values()].filter(a=>!loader.map(a.kind).has(a.id)&&!loader.pending.has(a.kind+a.id)&&!loader.retrying.has(a.kind+a.id)&&!loader.localDeferred.has(a.kind+a.id)).length+' beyond queue, '+loader.active+' active, oldest '+Math.round(Math.max(0,...[...loader.inflight.values()].map(t=>performance.now()-t))/1000)+' s, '+loader.retrying.size+' network retry, '+loader.localDeferred.size+' local budget deferred) · '+(config.rawTextures?Math.max(0,(loader.disk?.hits??0)-loader.decodedHits):result.diskCacheHits??0)+' raw disk cache hits · '+loader.decodedHits+' decoded texture cache hits · '+loader.decodedMeshHits+' decoded mesh cache hits · '+loader.upgrades+' quality upgrades · '+(loader.deliveryFailures??0)+' worker delivery errors · '+loader.geometryRepairCount+' geometry repairs · '+loader.networkActive+' active network (cache '+((config.rawTextures?!!loader.disk:config.assetCache)?'enabled':'disabled')+') · '+loader.failures+' unavailable · '+loader.busyCount+' temporary busy replies · '+(m.decoding??0)+' decoding on relay · '+(m.downloads??0)+' transfers / '+(m.attempts??0)+' attempts / '+(m.errors??0)+' errors · '+(m.fallbackAttempts??0)+' alternate CAPS requests / '+(m.fallbackRecovered??0)+' recovered, '+((m.downloadBytes??0)/1048576).toFixed(1)+' MiB · CAPS '+(m.capsConnectionsOpened??0)+' opened / '+(m.capsConnectionsReused??0)+' reused · mean HTTP '+(m.transferMs??0)+' ms / relay decode '+(m.decodeMs??0)+' ms · client body '+Math.round(loader.bodyMs/Math.max(1,loader.bodyCount))+' ms / image decode '+Math.round((loader.decoder?.decodeMs??0)/Math.max(1,loader.decoder?.completed??0))+' ms / worker wait '+Math.round((loader.decoder?.waitMs??0)/Math.max(1,loader.decoder?.completed??0))+' ms / mesh decode '+Math.round((loader.meshDecoder?.decodeMs??0)/Math.max(1,loader.meshDecoder?.completed??0))+' ms / material decode '+Math.round(loader.materialDecodeMs/Math.max(1,loader.materialDecodeCount))+' ms · '+(loader.decoder?.lanes.length??0)+' client workers · WASM '+(loader.decoder?.backends.openjpeg??0)+' / JS '+(loader.decoder?.backends.javascript??0)+' / reduced decode '+(loader.decoder?.reduced??0)+' · raw dedup '+loader.rawReuse+' · scene build '+buildMs+ ' ms (worker) · GPU upload '+uploadMs+' ms · '+receivedObjects+' received · '+(result.backlog??0)+' queued packets · '+(result.cacheMisses??0)+' cache misses · '+config.bandwidthKbps+' kbit/s requested'+(loader.failureTypes.size?' · client failures: '+[...loader.failureTypes].map(([k,v])=>k+' '+v).join(', '):'')+(Object.keys(m.errorTypes??{}).length?' · upstream failures: '+Object.entries(m.errorTypes).map(([k,v])=>k+' '+v).join(', '):'');
      }
      if(result.closed){finish('Simulator session closed. Last scene remains visible.');return;}
    } catch(e){if(session===active)finish('Gateway connection ended: '+e.message);return;}
    finally{polling=false;}
    if(session===active)timer=setTimeout(poll,resultBacklog?15:config.publicRelay?35:dirty?120:200);
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(session)return;
    let avatar;try{avatar=parseAvatarName(form.elements.avatar.value);}catch(e){status.textContent=e.message;return;}
    const data={...avatar,password:password.value,start:form.elements.start.value,startRegion:startRegion.value,allowInsecure:consent.checked};
    password.value='';
    login.disabled=true; form.querySelectorAll('input,select').forEach(e=>e.disabled=true);status.textContent='Connecting to OpenSimulator…';
    callbacks.setOfflineControls(false);
    try {
      const result=await request('login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      session=result;poseReader=new AgentPoseReader(result.agent);running=flying=lastRunning=lastFlying=false;modeUI();name=data.first+' '+data.last;pos=null;ownPosition=null;arrived=false;serial=0;lastFlags=flags=0;keys.clear();
      if(!core.live_terrain_begin(result.width,result.height))throw Error('Unsupported region size.');
      startSceneWorker(result);objectDirty=true;lastObjects=0;chatLog.replaceChildren();drawn=false;dirty=false;lastBuild=0;region='Waiting for simulator';
      loader?.stop();terrainInfo=null;lastView=null;lastSentView=null;viewSending=false;lastViewAttempt=0;buildMs=0;capsState='Waiting for CAPS';loader=new AssetLoader(auth(),(kind,id)=>{if(kind==='mesh'||kind==='sculpt')deliverGeometry(worker,kind,id,loader.map(kind).get(id));else if(kind==='legacy'||kind==='pbr'){worker?.postMessage({type:'material',kind,id,material:loader.map(kind).get(id)});}},callbacks.setTexture,config.assetConcurrency,!!config.rawTextures,cacheSetting.checked?location.origin+'|'+config.loginUri+'|'+result.agent:null,{cacheMiB:Number(document.querySelector('#asset-cache-size').value),workers:Number(document.querySelector('#decode-workers').value),canAdmitTexture:callbacks.canAdmitTexture});
      callbacks.clearScene();
      connection.textContent='Connecting';progress.textContent='0% of terrain samples';logout.disabled=false;
      status.textContent='Grid accepted login. Waiting for simulator packets.';
      poll();
    } catch(e){if(session){try{await request('logout',{method:'POST',headers:auth()});}catch{}}finish(e.message);}
    finally{data.password='';}
  });
  logout.addEventListener('click',async()=>{
    if(!session)return;
    stopControls();logout.disabled=true; status.textContent='Disconnecting…';
    try{await request('logout',{method:'POST',headers:auth()});}
    catch(e){finish(e.message);}
  });
  window.addEventListener('pagehide',()=>{
    if(session)fetch('./api/logout',{method:'POST',headers:auth(),keepalive:true}).catch(()=>{});
  });
  return true;
}











