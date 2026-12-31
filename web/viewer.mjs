import {cameraPose,normalizeHeading,PoseSmoother,panCamera} from './navigation.mjs';
import {waterVertices} from './world-water.mjs';
import {ENV_BYTES,ENV_WGSL,skyWGSL,waterWGSL,localEnvironment,presetPhase,direction,packEnvironment} from './environment.mjs';
import {litSurfaceWGSL,LIT_STRIDE,mapSlots,materialUniform} from './lit-materials.mjs';
import {objectSurfaceWGSL,textureHasBlend} from './materials.mjs';
import {textureUpgradeEdge} from './decoded-cache.mjs';
import {texturePlan,mipBytes,TEXTURE_BUDGET} from './texture-budget.mjs';
import { multiply, lookAt, perspective } from './math.mjs';
import { dimensions, loadTerrain, sceneData } from './terrain.mjs';
import { activateLive } from './live.mjs';
import { initWorkspace } from './workspace.mjs';

const canvas = document.querySelector('#scene');
const status = document.querySelector('#status');
const reset = document.querySelector('#reset');
const camera = { yaw: 0.75, pitch: 0.42, distance: 18, target: [0, 0, 0] };
let home={distance:18,target:[0,0,0]};
const initial = () => Object.assign(camera, {yaw:home.yaw??0.75, pitch:home.pitch??0.65, distance:home.distance, target:[...home.target]});
let alive = true;

async function start() {
  if (!window.isSecureContext || !navigator.gpu) throw new Error('WebGPU is unavailable. Use a compatible browser on HTTPS or localhost.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('No compatible WebGPU adapter was found.');
  const device = await adapter.requestDevice();
  device.lost.then(info => { if(!alive)return; alive = false; reset.disabled = true; document.querySelector('#file').disabled=true; document.querySelector('#sample').disabled=true; status.textContent = 'GPU device lost: ' + info.message + '. Reload to retry.'; });
  device.addEventListener('uncapturederror', event => { if(!alive)return; alive=false; reset.disabled=true; document.querySelector('#file').disabled=true; document.querySelector('#sample').disabled=true; status.textContent = 'WebGPU error: ' + event.error.message; });
  const result = await fetch('./eclipse_core.wasm');
  if (!result.ok) throw new Error('WebAssembly module missing. Build the project first.');
  const { instance } = await WebAssembly.instantiate(await result.arrayBuffer());
  const core = instance.exports;
  let count=0, buffer, span=64, objectBuffer, objectCount=0, waterBuffer, waterCount=0, rootWater=null, neighborWater=new Map(), liveHome=null, batches=[], textures=new Map(), terrainConfig=null, terrainBinding=null, neighborTerrain=new Map(), textureBytes=0,environment=null,defaultEnvironment=null,environmentStart=0,environmentTimer=0,environmentBinds=new Map(),textureDemand=new Set(),texturePriorities=new Map(),textureEvictions=0,framePending=false;
  const budget=()=>Number(document.querySelector("#texture-memory").value)*1048576;
  const envMode=()=>document.querySelector("#environment-mode").value;
  const animationRate=()=>Number(document.querySelector("#environment-rate").value);
  const environmentChoice=document.querySelector('#environment-mode');
  const currentAltitude=()=>avatarPosition?.[1]??liveHome?.target[1]??camera.target[1];
  function environmentSettings(){return localEnvironment(environment,defaultEnvironment,envMode(),(performance.now()-environmentStart)/1000,currentAltitude());}
  function updateEnvironmentLabel(){
    const fixed=presetPhase(defaultEnvironment,envMode(),currentAltitude());
    document.querySelector('#environment-status').textContent=fixed!==null?'Local '+envMode()+' · OpenSim default day cycle':environment?environment.source+' · local interpolated sky/water':'No usable grid environment · fallback sky/water';
    for(const option of environmentChoice.options)if(['sunrise','midday','sunset','midnight'].includes(option.value))option.disabled=!defaultEnvironment?.cycle;
  }
  function setEnvironment(value){
    clearInterval(environmentTimer);environment=value??null;environmentStart=performance.now();environmentBinds.clear();
    updateEnvironmentLabel();
    if(environment)environmentTimer=setInterval(()=>{if(!document.hidden&&alive&&!framePending&&animationRate()>0&&performance.now()-lastDraw>=1000/animationRate())invalidate();},16);
    invalidate();
  }
  function setDefaultEnvironment(value){defaultEnvironment=value??null;updateEnvironmentLabel();invalidate();}
  environmentChoice.addEventListener('change',()=>{updateEnvironmentLabel();invalidate();});
  function clearAssets(){rootWater=null;neighborWater.clear();for(const key of neighborTerrain.keys())removeNeighborTerrain(key);for(const t of litBindings.values())t.buffer.destroy();litBindings.clear();for(const t of alphaBindings.values())t.buffer.destroy();alphaBindings.clear();for(const b of batches)b.buffer?.destroy();batches=[];for(const t of textures.values())t.texture.destroy();textures.clear();textureBytes=0;textureEvictions=0;textureDemand.clear();texturePriorities.clear();terrainConfig=null;terrainBinding=null;clearInterval(environmentTimer);environment=null;defaultEnvironment=null;environmentBinds.clear();document.querySelector("#environment-status").textContent="Default preview";document.querySelector("#celestial-status").textContent="";}
  function planFor(w,h,priority,old){
    const count=textures.size-(old?1:0),capacity=Math.max(count+1,textureDemand.size,1);
    const reserveEdge=capacity*128*128*4*1.34>budget()*.75?64:128;
    return texturePlan(w,h,{used:textureBytes-(old?.bytes??0),count,priority,capacity,budget:budget(),reserveEdge});
  }
  function shrinkCandidate(id){
    let best=null,score=-Infinity;
    for(const [key,t] of textures){
      const priority=texturePriorities.get(key)??100;
      if(key===id||priority< -1000||Math.max(t.w,t.h)<=64||t.levels<2)continue;
      const rank=priority+Math.log2(Math.max(t.w,t.h))*8;
      if(rank>score){best=[key,t];score=rank;}
    }
    return best;
  }
  function shrinkTexture(key,t){
    const w=Math.max(1,t.w>>1),h=Math.max(1,t.h>>1),levels=t.levels-1,bytes=mipBytes(w,h);
    const texture=device.createTexture({size:[w,h],mipLevelCount:levels,format:key.startsWith('data:')?'rgba8unorm':'rgba8unorm-srgb',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC|GPUTextureUsage.RENDER_ATTACHMENT});
    const encoder=device.createCommandEncoder();
    for(let i=0;i<levels;i++)encoder.copyTextureToTexture({texture:t.texture,mipLevel:i+1},{texture,mipLevel:i},[Math.max(1,w>>i),Math.max(1,h>>i),1]);
    device.queue.submit([encoder.finish()]);t.texture.destroy();
    textures.set(key,{...t,texture,view:texture.createView(),binding:null,w,h,levels,bytes,reduced:true});
    textureBytes+=bytes-t.bytes;environmentBinds.clear();
    if(terrainConfig?.textures.includes(key))terrainBinding=null;
    for(const tile of neighborTerrain.values())if(tile.config?.textures?.includes(key))tile.binding=null;
  }
  function canAdmitTexture(id,priority){
    if(textures.has(id))return true;
    if(planFor(128,128,priority,null))return true;
    for(const [key] of textures)if(!textureDemand.has(key)&&!terrainConfig?.textures.includes(key)&&![...neighborTerrain.values()].some(t=>t.config?.textures?.includes(key)))return true;
    return !!shrinkCandidate(id);
  }
  function setTextureDemand(items){
    texturePriorities=new Map(items.map(a=>[a.kind==='data'?'data:'+a.id:a.id,a.priority]));
    textureDemand=new Set(texturePriorities.keys());
    const upgrades=[];
    for(const a of items){
      const t=textures.get(a.kind==='data'?'data:'+a.id:a.id);if(!t||!t.reduced)continue;
      const plan=planFor(t.sw,t.sh,a.priority,t);
      const edge=textureUpgradeEdge(a.priority,plan,Math.max(t.w,t.h));if(edge!==null)upgrades.push({...a,edge});
    }
    return upgrades.sort((a,b)=>a.priority-b.priority);
  }
  function textureStats(){return {bytes:textureBytes,budget:budget(),resident:textures.size,required:textureDemand.size,missing:[...textureDemand].filter(id=>!textures.has(id)).length,reduced:[...textures.values()].filter(t=>t.reduced).length,evictions:textureEvictions,fps:Math.round(fps)};}
  function setTexture(id,bitmap,alpha=true,priority=0){
    const previous=textures.get(id),evicted=[];
    let plan=planFor(bitmap.width,bitmap.height,priority,previous);
    if(previous&&(!plan||Math.max(plan.w,plan.h)<=Math.max(previous.w,previous.h)))return [];
    if(!plan){
      // Never recycle a texture still required by the visible scene.
      for(const [old,t] of textures){
        if(textureDemand.has(old)||terrainConfig?.textures.includes(old)||[...neighborTerrain.values()].some(t=>t.config?.textures?.includes(old))||old===id)continue;
        t.texture.destroy();textures.delete(old);textureBytes-=t.bytes;textureEvictions++;evicted.push(old);
        plan=planFor(bitmap.width,bitmap.height,priority,previous);
        if(plan)break;
      }
    }
    while(!plan&&!previous){
      const candidate=shrinkCandidate(id);if(!candidate)break;
      shrinkTexture(...candidate);plan=planFor(bitmap.width,bitmap.height,priority,previous);
    }
    if(!plan)throw Error('Local GPU texture budget reached');
    const {w,h,bytes,levels}=plan,sw=bitmap.sourceWidth??bitmap.width,sh=bitmap.sourceHeight??bitmap.height;
    const dataMap=id.startsWith('data:'),texFormat=dataMap?'rgba8unorm':'rgba8unorm-srgb',mip=dataMap?dataMipPipeline:mipPipeline;
    const usage=GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC|GPUTextureUsage.RENDER_ATTACHMENT;
    const texture=device.createTexture({size:[w,h],mipLevelCount:levels,format:texFormat,usage});
    // Resample in GPU space; unlike Canvas2D, independent material channels
    // are not premultiplied and numerical maps use linear UNORM filtering.
    const writeImage=(target,w,h)=>bitmap.pixels?device.queue.writeTexture({texture:target},bitmap.pixels,{bytesPerRow:w*4},[w,h]):device.queue.copyExternalImageToTexture({source:bitmap},{texture:target,premultipliedAlpha:false},[w,h]);
    let staging=null;
    const encoder=device.createCommandEncoder();
    const resample=(from,to)=>{
      const bind=device.createBindGroup({layout:mip.getBindGroupLayout(0),entries:[{binding:0,resource:mipSampler},{binding:1,resource:from}]});
      const pass=encoder.beginRenderPass({colorAttachments:[{view:to,loadOp:'clear',storeOp:'store',clearValue:{r:0,g:0,b:0,a:0}}]});
      pass.setPipeline(mip);pass.setBindGroup(0,bind);pass.draw(3);pass.end();
    };
    if(w!==bitmap.width||h!==bitmap.height){
      staging=device.createTexture({size:[bitmap.width,bitmap.height],format:texFormat,usage});
      writeImage(staging,bitmap.width,bitmap.height);
      resample(staging.createView(),texture.createView({baseMipLevel:0,mipLevelCount:1}));
    }else writeImage(texture,w,h);
    for(let level=1;level<levels;level++){
      resample(texture.createView({baseMipLevel:level-1,mipLevelCount:1}),texture.createView({baseMipLevel:level,mipLevelCount:1}));
    }
    if(staging||levels>1)device.queue.submit([encoder.finish()]);
    staging?.destroy();
    if(previous){previous.texture.destroy();textureBytes-=previous.bytes;environmentBinds.clear();}
    textures.set(id,{texture,view:texture.createView(),alpha,bytes,w,h,sw,sh,levels,reduced:w<sw||h<sh});textureBytes+=bytes;
    if(terrainConfig?.textures.includes(id))terrainBinding=null;for(const t of neighborTerrain.values())if(t.config?.textures?.includes(id))t.binding=null;invalidate();return evicted;
  }
  function removeNeighborTerrain(key){const tile=neighborTerrain.get(key);if(!tile)return;tile.buffer?.destroy();tile.uniform?.destroy();neighborTerrain.delete(key);invalidate();}
  function uploadNeighborTerrain(tile,metadata){
    const old=neighborTerrain.get(tile.regionKey),size=tile.vertices.byteLength;
    if(!size||tile.vertices.length!==tile.count*6)return;
    let entry=old;
    if(!entry){entry={uniform:device.createBuffer({size:48,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),binding:null,capacity:0};neighborTerrain.set(tile.regionKey,entry);}
    if(entry.capacity>=size&&entry.buffer)device.queue.writeBuffer(entry.buffer,0,tile.vertices);
    else{entry.buffer?.destroy();entry.buffer=makeBuffer(tile.vertices);entry.capacity=size;}
    entry.count=tile.count;
    if(entry.generation!==tile.generation){entry.generation=tile.generation;entry.binding=null;
      entry.config=metadata.terrain?{...metadata.terrain,w:metadata.width,h:metadata.height,center:tile.center}:null;}
    invalidate();
  }
  function setTerrainTextures(config,w,h){terrainConfig=config?{...config,w,h}:null;terrainBinding=null;invalidate();}
  const makeBuffer=(vertices)=>{if(!vertices.length)return null;const b=device.createBuffer({size:vertices.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});device.queue.writeBuffer(b,0,vertices);return b;};
  function uploadObjects(result){
    const old=new Map(batches.map(b=>[b.id,b])),next=[];
    for(const b of result.batches){
      const previous=old.get(b.id);old.delete(b.id);
      if(b.vertices===null){if(previous)next.push({...previous,textureId:b.textureId??b.id,alphaMode:b.alphaMode??0,alphaCutoff:b.alphaCutoff??0,litMaterial:b.litMaterial,stride:b.stride??9,hasAlpha:b.hasAlpha});continue;}
      const count=b.vertices.length/(b.stride??9);
      if(previous?.buffer&&previous.capacity>=b.vertices.byteLength&&count){
        device.queue.writeBuffer(previous.buffer,0,b.vertices);next.push({...previous,count,textureId:b.textureId??b.id,alphaMode:b.alphaMode??0,alphaCutoff:b.alphaCutoff??0,litMaterial:b.litMaterial,stride:b.stride??9,hasAlpha:b.hasAlpha});
      }else{
        previous?.buffer?.destroy();next.push({id:b.id,textureId:b.textureId??b.id,alphaMode:b.alphaMode??0,alphaCutoff:b.alphaCutoff??0,buffer:makeBuffer(b.vertices),count,capacity:b.vertices.byteLength,litMaterial:b.litMaterial,stride:b.stride??9,hasAlpha:b.hasAlpha});
      }
    }
    for(const b of old.values())b.buffer?.destroy();batches=next;
    const activeLit=new Set(batches.filter(b=>b.litMaterial).map(b=>b.id));for(const [key,value] of litBindings)if(!activeLit.has(key)){value.buffer.destroy();litBindings.delete(key);}
    const modes=new Set(batches.map(b=>b.alphaMode+'|'+b.alphaCutoff));for(const [key,value] of alphaBindings)if(!modes.has(key)){value.buffer.destroy();alphaBindings.delete(key);}
    document.querySelector('#object-summary').textContent=result.rendered+' entities · '+result.meshCount+' meshes · '+(result.sculptCount??0)+' sculpties · '+result.proxies+' bounds';
    document.querySelector('#material-status').textContent=(result.solidObjects??0)+' plain · '+(result.texturedObjects??0)+' textured · '+(result.mixedObjects??0)+' mixed objects · '+(result.legacyMaterialReady??0)+'/'+(result.legacyMaterialCount??0)+' legacy materials · '+(result.pbrMaterialReady??0)+'/'+(result.pbrMaterialCount??0)+' PBR direct-lit materials (no probes/overrides yet) · '+(result.specialFaces??0)+' faces with bump/shiny/glow/texgen (not fully rendered)'+(Object.keys(result.unsupportedShapes??{}).length?' · unsupported shape families: '+Object.entries(result.unsupportedShapes).map(([k,v])=>k+' '+v).join(', '):'');
    document.querySelector('#objects').textContent=result.rendered+' drawn · '+result.primCount+' prims · '+result.meshCount+'/'+(result.meshInstances??result.meshCandidates??result.meshCount)+' drawn mesh instances · '+(result.lodReduced??0)+' reduced LOD · '+(result.protectedSurfaceLod??0)+' protected surface LOD · '+(result.meshInvisible??0)+' decoded but no visible faces · '+(result.invalidGeometryIds??0)+' invalid mesh/sculpt IDs · '+(result.budgetDeferred??0)+' geometry budget deferred · '+(result.softOverrun??0)+' minimum-LOD over target · '+(result.materialDeferred??0)+' material faces deferred · '+(result.triangles??0)+' object triangles · '+(result.sculptCount??0)+' sculpties · '+result.proxies+' bounds · '+result.avatars+' avatars detected · '+result.skipped+' skipped · '+(result.culled??0)+' outside draw distance · unsupported: '+(result.meshWaiting??0)+' mesh pending, '+(result.meshUnavailable??0)+' mesh unavailable, '+(result.sculptBounds??0)+' sculpt, '+(result.shapeBounds??0)+' complex prim'+(result.errors?' · '+result.errors+' decode errors':'');
    invalidate();
  }
  function rebuildWater(){
    const vertices=rootWater?waterVertices(rootWater.w,rootWater.h,rootWater.y,neighborWater.values()):new Float32Array();
    waterBuffer?.destroy();waterBuffer=makeBuffer(vertices);waterCount=vertices.length/6;invalidate();
  }
  function setWater(w,h,y){rootWater={w,h,y};rebuildWater();}
  function setNeighborWater(key,metadata){neighborWater.set(key,metadata);rebuildWater();}
  function removeNeighborWater(key){if(neighborWater.delete(key))rebuildWater();}
  const smoother=new PoseSmoother();let followPose=true;let avatarHeading=0,avatarPosition=null,cameraMode='rear',cameraPitch=.32,cameraDistance=8;
  const modeSelect=document.querySelector('#camera-mode');
  function setMode(mode){cameraMode=mode;modeSelect.value=mode;if(mode!=='free'&&avatarPosition){cameraPitch=mode==='first'?0:.32;applyAvatarCamera();}invalidate();}
  function applyAvatarCamera(){if(avatarPosition&&cameraMode!=='free')Object.assign(camera,cameraPose(cameraMode,smoother.current??avatarPosition,avatarHeading,cameraPitch,cameraDistance));}
  function turnAvatar(heading){avatarHeading=normalizeHeading(heading);if(liveHome)liveHome.yaw=avatarHeading-Math.PI/2;applyAvatarCamera();invalidate();}
  function focusPosition(pos,w,h,heading){
    avatarHeading=Number.isFinite(heading)?normalizeHeading(heading):0;
    avatarPosition=[pos[0]-(w-1)/2,pos[2],(h-1)/2-pos[1]];
    followPose=true;smoother.reset(avatarPosition);liveHome=cameraPose('rear',avatarPosition,avatarHeading,.32,8);home=liveHome;
    cameraDistance=8;setMode('rear');
  }
  function focusObject(pos,w,h){setMode('free');camera.target=[pos[0]-(w-1)/2,pos[2]+1,(h-1)/2-pos[1]];camera.distance=18;invalidate();}
  function trackPosition(pos,w,h,follow){
    avatarPosition=[pos[0]-(w-1)/2,pos[2],(h-1)/2-pos[1]];
    liveHome=cameraPose('rear',avatarPosition,avatarHeading,.32,8);home=liveHome;
    smoother.set(avatarPosition);
    followPose=follow||cameraMode==='first'||document.querySelector('#follow-avatar').checked;invalidate();
  }
  function adjustCamera(dx,dy){
    if(avatarPosition&&cameraMode==='first'){turnAvatar(avatarHeading+dx);cameraPitch=Math.max(-1.45,Math.min(1.45,cameraPitch+dy));applyAvatarCamera();}
    else if(avatarPosition&&cameraMode!=='free'&&dx===0){cameraPitch=Math.max(-1.45,Math.min(1.45,cameraPitch+dy));applyAvatarCamera();}
    else {if(avatarPosition&&cameraMode!=='free')setMode('free');camera.yaw+=dx;camera.pitch=Math.max(-1.45,Math.min(1.45,camera.pitch+dy));}
    invalidate();
  }
  function zoomCamera(factor){
    if(avatarPosition&&cameraMode==='first'){if(factor>1.025){cameraDistance=3;setMode('rear');}return;}
    if(avatarPosition&&cameraMode!=='free'){
      if(cameraMode==='rear'&&cameraDistance*factor<1.6){setMode('first');return;}
      cameraDistance=Math.max(1.6,Math.min(span*6,cameraDistance*factor));applyAvatarCamera();
    }else camera.distance=Math.max(1,Math.min(span*6,camera.distance*factor));invalidate();
  }
  function recenterOnMovement(){if(avatarPosition&&cameraMode==='free'&&document.querySelector('#follow-avatar').checked){cameraDistance=8;setMode('rear');}}
  function pan(dx,dy){if(avatarPosition&&cameraMode==='first')return;if(avatarPosition)setMode('free');camera.target=panCamera(camera,dx,dy,canvas.clientHeight);invalidate();}
  document.addEventListener('keydown',e=>{
    if(!avatarPosition||e.ctrlKey||e.altKey||e.metaKey||e.repeat||/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)||!document.querySelector('#login-layer').hidden)return;
    if(e.key.toLowerCase()==='m'){e.preventDefault();setMode(cameraMode==='first'?'rear':'first');}
    else if(e.key==='Escape'){e.preventDefault();cameraDistance=8;setMode('rear');}
  });
  modeSelect.addEventListener('change',()=>setMode(modeSelect.value));
  function focusCelestial(which){
    if(!avatarPosition||(!environment&&!defaultEnvironment))return;
    const settings=environmentSettings();
    const sun=direction(settings.sun_rotation,settings.sun??[0,.8,-.6]);
    const v=which==='moon'?direction(settings.moon_rotation,sun.map(x=>-x)):sun;
    const mag=Math.hypot(...v);if(!mag)return;
    const d=v.map(x=>x/mag),{yaw,pitch,distance,target}=camera;
    const eye=[target[0]+distance*Math.cos(pitch)*Math.sin(yaw),target[1]+distance*Math.sin(pitch),target[2]+distance*Math.cos(pitch)*Math.cos(yaw)];
    setMode('free');camera.yaw=Math.atan2(-d[0],-d[2]);camera.pitch=Math.max(-1.55,Math.min(1.55,-Math.asin(d[1])));
    camera.target=eye.map((x,i)=>x+d[i]*distance);invalidate();
  }
  document.querySelector('#look-moon').addEventListener('click',()=>focusCelestial('moon'));
  document.querySelector('#look-sun').addEventListener('click',()=>focusCelestial('sun'));
  const input=document.querySelector('#file');
  const widthInput=document.querySelector('#region-width');
  const sampleButton=document.querySelector('#sample');
  function uploadScene(source,reframe=true) {
    const data=sceneData(core);
    const next=device.createBuffer({size:data.vertices.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(next,0,data.vertices);
    buffer?.destroy();
    buffer=next; count=data.count;
    span=Math.max(data.width,data.height,data.max-data.min);
    home=liveHome||{distance:span*1.65,target:[0,(data.min+data.max)/2,0]};
    if(reframe){if(liveHome)applyAvatarCamera();else initial();}
    document.querySelector('#source').textContent=source;
    document.querySelector('#region').textContent=data.width+' × '+data.height+' m';
    document.querySelector('#geometry').textContent=(count/3).toLocaleString()+' triangles · Rust/WASM';
    document.querySelector('#elevation').textContent=data.min.toFixed(1)+' to '+data.max.toFixed(1)+' m';
  }
  function showFixture() {
    clearAssets();liveHome=null;avatarPosition=null;objectBuffer?.destroy();objectBuffer=null;objectCount=0;waterBuffer?.destroy();waterBuffer=null;waterCount=0;document.querySelector('#objects').textContent='Offline';
    if (!core.scene_load_fixture()) throw Error('Protocol fixture decode failed.');
    uploadScene('Synthetic LayerData protocol fixture');
    status.textContent='Terrain decoded in the browser. Open an R32 file to view your own region.';
  }
  const uniforms = device.createBuffer({size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('Unable to create the WebGPU canvas.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({device,format,alphaMode:'opaque'});
  const shader = device.createShaderModule({code:`
    struct Camera { viewProjection: mat4x4<f32> }
    @group(0) @binding(0) var<uniform> camera: Camera;
    struct VertexOutput { @builtin(position) position: vec4<f32>, @location(0) color: vec3<f32> }
    @vertex fn vs(@location(0) position: vec3<f32>, @location(1) color: vec3<f32>) -> VertexOutput {
      var out: VertexOutput;
      out.position = camera.viewProjection * vec4<f32>(position, 1.0);
      out.color = color;
      return out;
    }
    @fragment fn fs(in: VertexOutput) -> @location(0) vec4<f32> { return vec4<f32>(in.color, 1.0); }
    @fragment fn water(in: VertexOutput) -> @location(0) vec4<f32> { return vec4<f32>(in.color, 0.62); }
  `});
  const cameraLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.VERTEX,buffer:{type:'uniform'}}]});
  const worldLayout=device.createPipelineLayout({bindGroupLayouts:[cameraLayout]});
  const pipeline = await device.createRenderPipelineAsync({
    layout:worldLayout,
    vertex:{module:shader,entryPoint:'vs',buffers:[{arrayStride:24,attributes:[{shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x3'}]}]},
    fragment:{module:shader,entryPoint:'fs',targets:[{format}]},
    primitive:{topology:'triangle-list'},
    depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'}
  });
  const binding = device.createBindGroup({layout:cameraLayout,entries:[{binding:0,resource:{buffer:uniforms}}]});
  // Camera-relative atmospheric approximation from the read-only region
  // snapshot. The horizon is world-space, not screen-height dependent.
  const envUniform=device.createBuffer({size:ENV_BYTES,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const envLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}}]});
  const envBinding=device.createBindGroup({layout:envLayout,entries:[{binding:0,resource:{buffer:envUniform}}]});
  const envTextureLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,sampler:{}},{binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{}},{binding:2,visibility:GPUShaderStage.FRAGMENT,texture:{}},{binding:3,visibility:GPUShaderStage.FRAGMENT,texture:{}}]});
  const skyShader=device.createShaderModule({code:skyWGSL});
  const skyPipeline=await device.createRenderPipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[envLayout,envTextureLayout]}),vertex:{module:skyShader,entryPoint:'vs'},fragment:{module:skyShader,entryPoint:'fs',targets:[{format}]},depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'always'}});
  const waterShader=device.createShaderModule({code:waterWGSL});
  const waterPipeline=await device.createRenderPipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[cameraLayout,envLayout,envTextureLayout]}),vertex:{module:waterShader,entryPoint:'vs',buffers:[{arrayStride:24,attributes:[{shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32'}]}]},fragment:{module:waterShader,entryPoint:'fs',targets:[{format,blend:{color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}}}]},primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'less'}});
  function environmentBind(slot,view,sunView,moonView){
    view=view??whiteView;sunView=sunView??whiteView;moonView=moonView??whiteView;
    const old=environmentBinds.get(slot);if(old?.view===view&&old.sunView===sunView&&old.moonView===moonView)return old.bind;
    const bind=device.createBindGroup({layout:envTextureLayout,entries:[{binding:0,resource:sampler},{binding:1,resource:view},{binding:2,resource:sunView},{binding:3,resource:moonView}]});
    environmentBinds.set(slot,{view,sunView,moonView,bind});return bind;
  }

  // Per-face asset textures. White fallback until the actual texture arrives.
  const white=device.createTexture({size:[1,1],format:'rgba8unorm-srgb',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
  device.queue.writeTexture({texture:white},new Uint8Array([255,255,255,255]),{bytesPerRow:4},[1,1]);
  const whiteView=white.createView();
  const sampler=device.createSampler({addressModeU:'repeat',addressModeV:'repeat',magFilter:'linear',minFilter:'linear',mipmapFilter:'linear',maxAnisotropy:4});
  const mipSampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
  const mipShader=device.createShaderModule({code:`
    @group(0) @binding(0) var smp:sampler;
    @group(0) @binding(1) var sourceTex:texture_2d<f32>;
    struct MipV { @builtin(position) pos:vec4f, @location(0) uv:vec2f };
    @vertex fn vs(@builtin(vertex_index) n:u32)->MipV {
      let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
      var o:MipV;o.pos=vec4f(p[n],0,1);o.uv=vec2f(p[n].x*.5+.5,.5-p[n].y*.5);return o;
    }
    @fragment fn fs(i:MipV)->@location(0) vec4f {return textureSampleLevel(sourceTex,smp,i.uv,0.0);}
  `});
  const mipPipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:mipShader,entryPoint:'vs'},fragment:{module:mipShader,entryPoint:'fs',targets:[{format:'rgba8unorm-srgb'}]},primitive:{topology:'triangle-list'}});
  const dataMipPipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:mipShader,entryPoint:'vs'},fragment:{module:mipShader,entryPoint:'fs',targets:[{format:'rgba8unorm'}]},primitive:{topology:'triangle-list'}});
  const textureLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,sampler:{}},{binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{}}]});
  // Opaque and partial-alpha fragments are rendered separately. Weighted
  // blended order-independent transparency avoids sorting thousands of faces.
  const alphaLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}}]});
  const alphaBindings=new Map();
  function alphaBind(b){const key=b.alphaMode+'|'+b.alphaCutoff;let t=alphaBindings.get(key);if(!t){const buffer=device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});device.queue.writeBuffer(buffer,0,new Float32Array([b.alphaMode,b.alphaCutoff,0,0]));t={buffer,binding:device.createBindGroup({layout:alphaLayout,entries:[{binding:0,resource:{buffer}}]})};alphaBindings.set(key,t);}return t.binding;}
  const texShader=device.createShaderModule({code:objectSurfaceWGSL
  });
  const texLayout=device.createPipelineLayout({bindGroupLayouts:[cameraLayout,textureLayout,alphaLayout]});
  const texVertex={module:texShader,entryPoint:'vs',buffers:[{arrayStride:36,attributes:[{shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x4'},{shaderLocation:2,offset:28,format:'float32x2'}]}]};
  const texPipeline=await device.createRenderPipelineAsync({layout:texLayout,vertex:texVertex,fragment:{module:texShader,entryPoint:'fs',targets:[{format}]},primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'}});
  const addBlend={srcFactor:'one',dstFactor:'one',operation:'add'};
  const revealBlend={srcFactor:'zero',dstFactor:'one-minus-src-alpha',operation:'add'};
  const transPipeline=await device.createRenderPipelineAsync({layout:texLayout,vertex:texVertex,fragment:{module:texShader,entryPoint:'fsTrans',targets:[{format:'rgba16float',blend:{color:addBlend,alpha:addBlend}},{format:'r8unorm',blend:{color:revealBlend,alpha:revealBlend}}]},primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'less'}});
  const litMapLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,sampler:{}},...Array.from({length:5},(_,i)=>({binding:i+1,visibility:GPUShaderStage.FRAGMENT,texture:{}}))]});
  const litParamLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}}]});
  const litLayout=device.createPipelineLayout({bindGroupLayouts:[cameraLayout,litMapLayout,litParamLayout,envLayout]});
  const litShader=device.createShaderModule({code:litSurfaceWGSL});
  const litVertex={module:litShader,entryPoint:'vs',buffers:[{arrayStride:LIT_STRIDE*4,attributes:[{shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x4'},{shaderLocation:2,offset:28,format:'float32x2'},{shaderLocation:3,offset:36,format:'float32x3'},{shaderLocation:4,offset:48,format:'float32x2'}]}]};
  const litPipeline=await device.createRenderPipelineAsync({layout:litLayout,vertex:litVertex,fragment:{module:litShader,entryPoint:'fs',targets:[{format}]},primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'}});
  const litTransPipeline=await device.createRenderPipelineAsync({layout:litLayout,vertex:litVertex,fragment:{module:litShader,entryPoint:'fsTrans',targets:[{format:'rgba16float',blend:{color:addBlend,alpha:addBlend}},{format:'r8unorm',blend:{color:revealBlend,alpha:revealBlend}}]},primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'less'}});
  const dataWhite=device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
  device.queue.writeTexture({texture:dataWhite},new Uint8Array([255,255,255,255]),{bytesPerRow:4},[1,1]);const dataWhiteView=dataWhite.createView();
  const litBindings=new Map();
  function litBind(b){
    const m=b.litMaterial.material,slots=mapSlots(m),resident=slots.map(({key})=>textures.get(key)?.view);
    const views=[textures.get(b.textureId)?.view??whiteView,...resident.map((v,i)=>v??(i===3?whiteView:dataWhiteView))];
    let entry=litBindings.get(b.id);
    if(entry&&views.every((v,i)=>v===entry.views[i]))return entry;
    if(!entry){const buffer=device.createBuffer({size:224,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});entry={buffer,params:device.createBindGroup({layout:litParamLayout,entries:[{binding:0,resource:{buffer}}]})};litBindings.set(b.id,entry);}
    device.queue.writeBuffer(entry.buffer,0,materialUniform(m,{mode:b.alphaMode,cutoff:b.alphaCutoff},resident.map(Boolean),b.litMaterial.fullbright));
    entry.views=views;entry.maps=device.createBindGroup({layout:litMapLayout,entries:[{binding:0,resource:sampler},...views.map((view,i)=>({binding:i+1,resource:view}))]});return entry;
  }
  function drawBatches(pass,list,transparent=false){
    // Avoid changing pipelines per face. Legacy fallback and actual material batches
    // share depth and OIT targets; draw each family in its own contiguous pass.
    for(const lit of [false,true]){
      pass.setPipeline(lit?(transparent?litTransPipeline:litPipeline):(transparent?transPipeline:texPipeline));pass.setBindGroup(0,binding);
      if(lit)pass.setBindGroup(3,envBinding);
      for(const b of list){
        if(!b.buffer||Boolean(b.litMaterial)!==lit)continue;
        if(lit){const entry=litBind(b);pass.setBindGroup(1,entry.maps);pass.setBindGroup(2,entry.params);}
        else{pass.setBindGroup(1,textureBind(b.textureId));pass.setBindGroup(2,alphaBind(b));}
        pass.setVertexBuffer(0,b.buffer);pass.draw(b.count);
      }
    }
  }
  const compositeShader=device.createShaderModule({code:`
    @group(0) @binding(0) var accum:texture_2d<f32>;
    @group(0) @binding(1) var reveal:texture_2d<f32>;
    @vertex fn vs(@builtin(vertex_index) n:u32)->@builtin(position) vec4f {
      let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));return vec4f(p[n],0,1);
    }
    @fragment fn fs(@builtin(position) p:vec4f)->@location(0) vec4f {
      let a=textureLoad(accum,vec2i(p.xy),0);let r=textureLoad(reveal,vec2i(p.xy),0).r;
      return vec4f(a.rgb/max(a.a,0.0001),1.0-r);
    }`});
  const compositePipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:compositeShader,entryPoint:'vs'},fragment:{module:compositeShader,entryPoint:'fs',targets:[{format,blend:{color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}}}]},primitive:{topology:'triangle-list'}});
  let accumTexture,revealTexture,compositeBinding;
  function clearTrans(){accumTexture?.destroy();revealTexture?.destroy();accumTexture=revealTexture=compositeBinding=null;}
  function ensureTrans(){
    if(accumTexture)return;
    const usage=GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING;
    accumTexture=device.createTexture({size:[width,height],format:'rgba16float',usage});
    revealTexture=device.createTexture({size:[width,height],format:'r8unorm',usage});
    compositeBinding=device.createBindGroup({layout:compositePipeline.getBindGroupLayout(0),entries:[{binding:0,resource:accumTexture.createView()},{binding:1,resource:revealTexture.createView()}]});
  }
  const whiteBinding=device.createBindGroup({layout:textureLayout,entries:[{binding:0,resource:sampler},{binding:1,resource:whiteView}]});
  function textureBind(id){const t=textures.get(id);if(!t)return whiteBinding;return t.binding??=device.createBindGroup({layout:textureLayout,entries:[{binding:0,resource:sampler},{binding:1,resource:t.view}]});}

  // The simulator supplies four detail texture IDs and start/range at the
  // four region corners. Blend by interpolated elevation. Not full EEP/PBR.
  const terrainUniform=device.createBuffer({size:48,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const terrainLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,sampler:{}},...Array.from({length:4},(_,i)=>({binding:i+1,visibility:GPUShaderStage.FRAGMENT,texture:{}})),{binding:5,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}}]});
  const landShader=device.createShaderModule({code:ENV_WGSL+
    "struct Camera { viewProjection:mat4x4f } @group(0) @binding(0) var<uniform> camera:Camera; struct Terrain { low:vec4f, span:vec4f, size:vec4f }; @group(1) @binding(0) var smp:sampler; @group(1) @binding(1) var t0:texture_2d<f32>; @group(1) @binding(2) var t1:texture_2d<f32>; @group(1) @binding(3) var t2:texture_2d<f32>; @group(1) @binding(4) var t3:texture_2d<f32>; @group(1) @binding(5) var<uniform> land:Terrain; @group(2) @binding(0) var<uniform> env:Env; struct V { @builtin(position) pos:vec4f,@location(0) world:vec3f,@location(1) color:vec3f }; @vertex fn vs(@location(0) p:vec3f,@location(1) c:vec3f)->V{var o:V;o.pos=camera.viewProjection*vec4f(p,1);o.world=p;o.color=c;return o;} fn interp(v:vec4f,p:vec2f)->f32{return mix(mix(v.x,v.z,p.x),mix(v.y,v.w,p.x),p.y);} @fragment fn fs(i:V)->@location(0) vec4f{let uv=i.world.xz/16.0;let local=clamp(vec2f((i.world.x-land.size.z)/land.size.x+.5,.5-(i.world.z-land.size.w)/land.size.y),vec2f(0),vec2f(1));let low=interp(land.low,local);let span=max(interp(land.span,local),.1);let level=clamp((i.world.y-low)/span*3.0,0.0,3.0);let a=textureSample(t0,smp,uv).rgb;let b=textureSample(t1,smp,uv).rgb;let c=textureSample(t2,smp,uv).rgb;let d=textureSample(t3,smp,uv).rgb;let col=mix(mix(a,b,clamp(level,0.0,1.0)),mix(c,d,clamp(level-2.0,0.0,1.0)),clamp(level-1.0,0.0,1.0));let normal=normalize(cross(dpdx(i.world),dpdy(i.world)));let light=env.ambient.rgb+env.sunlight.rgb*max(dot(normal*select(-1.0,1.0,normal.y>0.0),env.sun.xyz),0.0)*env.sun.w;return vec4f(pow(max(col*light,vec3f(0)),vec3f(1.0/2.2)),1);}"
  });
  const landPipeline=await device.createRenderPipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[cameraLayout,terrainLayout,envLayout]}),vertex:{module:landShader,entryPoint:'vs',buffers:[{arrayStride:24,attributes:[{shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x3'}]}]},fragment:{module:landShader,entryPoint:'fs',targets:[{format}]},primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'}});
  function landBind(){if(!terrainConfig)return null;const t=terrainConfig,available=t.textures.map(id=>textures.get(id)?.view);if(!available.some(Boolean))return null;if(!terrainBinding){const first=available.find(Boolean);device.queue.writeBuffer(terrainUniform,0,new Float32Array([...t.start,...t.range,t.w,t.h,0,0]));terrainBinding=device.createBindGroup({layout:terrainLayout,entries:[{binding:0,resource:sampler},...available.map((view,i)=>({binding:i+1,resource:view||first})),{binding:5,resource:{buffer:terrainUniform}}]});}return terrainBinding;}

  function neighborLandBind(tile){
    const t=tile.config;if(!t||!Array.isArray(t.textures)||t.textures.length!==4)return null;
    const available=t.textures.map(id=>textures.get(id)?.view);
    // Don't substitute an unrelated region texture when this region has not
    // delivered any of its own terrain assets yet.
    if(!available.some(Boolean))return null;
    if(!tile.binding){const first=available.find(Boolean);
      device.queue.writeBuffer(tile.uniform,0,new Float32Array([...t.start,...t.range,t.w,t.h,...t.center]));
      tile.binding=device.createBindGroup({layout:terrainLayout,entries:[{binding:0,resource:sampler},...available.map((view,i)=>({binding:i+1,resource:view||first})),{binding:5,resource:{buffer:tile.uniform}}]});
    }return tile.binding;
  }
  let depth, width=0, height=0;
  let scheduled=false,frameRequested=false,lastDraw=0,fps=0;
  function viewState(w,h){
    const {yaw,pitch,distance,target}=camera;
    const dx=Math.cos(pitch)*Math.sin(yaw),dy=Math.sin(pitch),dz=Math.cos(pitch)*Math.cos(yaw);
    const toSim=p=>[p[0]+(w-1)/2,(h-1)/2-p[2],p[1]];
    return {eye:toSim([target[0]+distance*dx,target[1]+distance*dy,target[2]+distance*dz]),anchor:toSim(target),at:[-dx,dz,-dy],far:Number(document.querySelector('#draw-distance').value),firstPerson:!!avatarPosition&&cameraMode==='first'};
  }
  // Local diagnostic avatar marker follows the pose stream, not scene rebuilds.
  const markerBase=[];
  for(let i=0;i<8;i++)for(let j=0;j<12;j++){
    const point=(a,b)=>{const t=Math.PI*a/8,p=2*Math.PI*b/12;return [.275*Math.sin(t)*Math.cos(p),.875*Math.cos(t),.275*Math.sin(t)*Math.sin(p)];};
    markerBase.push(point(i,j),point(i+1,j),point(i+1,j+1),point(i,j),point(i+1,j+1),point(i,j+1));
  }
  const markerVertices=new Float32Array(markerBase.length*6);let markerBuffer=null;
  function drawOwnMarker(pass){
    if(!avatarPosition||cameraMode==='first'||!document.querySelector('#avatar-markers').checked)return;
    const pos=smoother.current??avatarPosition;
    for(let i=0;i<markerBase.length;i++){const p=markerBase[i];markerVertices.set([p[0]+pos[0],p[1]+pos[1],p[2]+pos[2],.91,.73,.38],i*6);}
    if(!markerBuffer)markerBuffer=makeBuffer(markerVertices);else device.queue.writeBuffer(markerBuffer,0,markerVertices);
    pass.setPipeline(pipeline);pass.setBindGroup(0,binding);pass.setVertexBuffer(0,markerBuffer);pass.draw(markerBase.length);
  }
  function draw() {
    scheduled=false;
    if (!alive) return;
    if(framePending){frameRequested=true;return;}
    frameRequested=false;
    const now=performance.now(),delta=now-lastDraw;if(delta>0&&delta<1000)fps=fps?fps*.85+150/delta:1000/delta;else fps=0;lastDraw=now;
    if(avatarPosition){const moving=smoother.step(now);if(cameraMode!=='free'&&(followPose||cameraMode==='first'||document.querySelector('#follow-avatar').checked))applyAvatarCamera();if(moving)frameRequested=true;}
    const dpr=Math.min(window.devicePixelRatio || 1,2)*Number(document.querySelector('#render-scale').value);
    const w=Math.min(device.limits.maxTextureDimension2D,Math.max(1,Math.round(canvas.clientWidth*dpr)));
    const h=Math.min(device.limits.maxTextureDimension2D,Math.max(1,Math.round(canvas.clientHeight*dpr)));
    if (w!==width || h!==height) {
      width=w; height=h; canvas.width=w; canvas.height=h; depth?.destroy();clearTrans();
      depth=device.createTexture({size:[w,h],format:'depth24plus',usage:GPUTextureUsage.RENDER_ATTACHMENT});
    }
    const {yaw,pitch,distance,target}=camera;
    const eye=[target[0]+distance*Math.cos(pitch)*Math.sin(yaw),target[1]+distance*Math.sin(pitch),target[2]+distance*Math.cos(pitch)*Math.cos(yaw)];
    device.queue.writeBuffer(uniforms,0,multiply(perspective(Math.PI/3,width/height,Math.max(0.1,camera.distance/10000),Math.max(waterCount?10000:1000,camera.distance+span*4)),lookAt(eye,target)));
    const cp=Math.cos(pitch),sp=Math.sin(pitch),sy=Math.sin(yaw),cy=Math.cos(yaw);
    const seconds=(performance.now()-environmentStart)/1000;
    const settings=environmentSettings();
    const cloudView=textures.get('data:'+settings.cloud_id)?.view,normalView=textures.get('data:'+settings.normal_map)?.view;
    const sunView=textures.get(settings.sun_id)?.view,moonView=textures.get(settings.moon_id)?.view;
    if(environment||defaultEnvironment){
      const sun=direction(settings.sun_rotation,settings.sun??[0,.8,-.6]),moon=direction(settings.moon_rotation,sun.map(x=>-x));
      const elevation=d=>Math.round(Math.asin(Math.max(-1,Math.min(1,d[1])))*180/Math.PI);
      const note='Sun '+elevation(sun)+'° · Moon '+elevation(moon)+'° · '+(settings.moon_id?(moonView?'grid moon texture loaded':'grid moon texture pending/unavailable'):'no moon texture ID');
      const el=document.querySelector('#celestial-status');if(el.textContent!==note)el.textContent=note;
    }
    device.queue.writeBuffer(envUniform,0,packEnvironment(settings,[-cp*sy,-sp,-cp*cy,width/height,cy,0,-sy,0,-sp*sy,cp,-sp*cy,0,...eye,0],seconds,!!cloudView,!!normalView,!!sunView,!!moonView,envMode()==="compatible"));
    const encoder=device.createCommandEncoder();
    const colorView=context.getCurrentTexture().createView();
    const pass=encoder.beginRenderPass({
      colorAttachments:[{view:colorView,clearValue:{r:0.075,g:0.105,b:0.16,a:1},loadOp:'clear',storeOp:'store'}],
      depthStencilAttachment:{view:depth.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}
    });
    pass.setPipeline(skyPipeline);pass.setBindGroup(0,envBinding);pass.setBindGroup(1,environmentBind("cloud",cloudView,sunView,moonView));pass.draw(3);
    pass.setPipeline(pipeline);pass.setBindGroup(0,binding);
    if(buffer&&count){const land=landBind();if(land){pass.setPipeline(landPipeline);pass.setBindGroup(0,binding);pass.setBindGroup(1,land);pass.setBindGroup(2,envBinding);}pass.setVertexBuffer(0,buffer);pass.draw(count);}
    for(const tile of neighborTerrain.values()){
      if(!tile.buffer||!tile.count)continue;
      const land=neighborLandBind(tile);
      pass.setPipeline(land?landPipeline:pipeline);pass.setBindGroup(0,binding);
      if(land){pass.setBindGroup(1,land);pass.setBindGroup(2,envBinding);}
      pass.setVertexBuffer(0,tile.buffer);pass.draw(tile.count);
    }
    if(batches.length)drawBatches(pass,batches);
    drawOwnMarker(pass);
    if(waterBuffer&&waterCount&&document.querySelector('#water-visible').checked){pass.setPipeline(waterPipeline);pass.setBindGroup(0,binding);pass.setBindGroup(1,envBinding);pass.setBindGroup(2,environmentBind("water",normalView));pass.setVertexBuffer(0,waterBuffer);pass.draw(waterCount);}pass.end();
    const translucent=batches.filter(b=>b.buffer&&(b.hasAlpha||textureHasBlend(b.alphaMode)&&textures.get(b.textureId)?.alpha));
    if(translucent.length){
      ensureTrans();
      const transparent=encoder.beginRenderPass({
        colorAttachments:[{view:accumTexture.createView(),clearValue:{r:0,g:0,b:0,a:0},loadOp:'clear',storeOp:'store'},{view:revealTexture.createView(),clearValue:{r:1,g:1,b:1,a:1},loadOp:'clear',storeOp:'store'}],
        depthStencilAttachment:{view:depth.createView(),depthLoadOp:'load',depthStoreOp:'store'}
      });
      drawBatches(transparent,translucent,true);transparent.end();
      const composite=encoder.beginRenderPass({colorAttachments:[{view:colorView,loadOp:'load',storeOp:'store'}]});
      composite.setPipeline(compositePipeline);composite.setBindGroup(0,compositeBinding);composite.draw(3);composite.end();
    }
    device.queue.submit([encoder.finish()]);
    framePending=true;
    const complete=()=>{framePending=false;if(frameRequested)invalidate();};
    device.queue.onSubmittedWorkDone().then(complete,complete);
  }
  function invalidate(){if(!alive)return;frameRequested=true;if(!scheduled&&!framePending){scheduled=true;requestAnimationFrame(draw);}}
  new ResizeObserver(invalidate).observe(canvas);
  let pointer=null;
  canvas.addEventListener('pointerdown', e=>{if(pointer!==null)return;pointer=e.pointerId;canvas.setPointerCapture(pointer);canvas.focus();e.preventDefault();});
  canvas.addEventListener('pointermove',e=>{if(pointer!==e.pointerId)return;if((e.shiftKey||e.buttons&4)&&cameraMode!=='first'){pan(e.movementX,e.movementY);return;}const speed=Number(document.querySelector('#camera-sensitivity').value)/1000;adjustCamera(-e.movementX*speed,e.movementY*speed);});
  for(const name of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(name,e=>{if(pointer===e.pointerId)pointer=null;});
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoomCamera(Math.exp(e.deltaY*0.001));},{passive:false});
  canvas.addEventListener('keydown',e=>{if(avatarPosition)return;const step=Math.max(0.4,camera.distance*0.025);const moves={ArrowUp:[0,-step],ArrowDown:[0,step],ArrowLeft:[-step,0],ArrowRight:[step,0]};if(!moves[e.key])return;e.preventDefault();camera.target[0]+=moves[e.key][0];camera.target[2]+=moves[e.key][1];invalidate();});
  document.querySelector('#water-visible').addEventListener('change',invalidate);
  document.querySelector('#overview').addEventListener('click',()=>{if(avatarPosition)setMode('free');camera.target=[0,20,0];camera.distance=span*1.5;invalidate();});
  for(const id of ['render-scale','draw-distance','geometry-quality','camera-sensitivity','water-visible','bounds-visible','avatar-markers','follow-avatar','texture-memory','asset-cache-size','decode-workers','environment-mode','environment-rate']){
    const el=document.getElementById(id),isCheck=el.type==='checkbox',key='eclipse.graphics.'+id;
    try{const saved=localStorage.getItem(key);if(saved!==null){if(isCheck)el.checked=saved==='true';else if(el.tagName==='SELECT'){if([...el.options].some(o=>o.value===saved))el.value=saved;}else el.value=saved;}}catch{}
    el.addEventListener('change',()=>{try{localStorage.setItem(key,isCheck?String(el.checked):el.value);}catch{}invalidate();});
  }
  const workspace=initWorkspace({focusObject,moveCamera(action){
    if(action==='left')adjustCamera(-.15,0);else if(action==='right')adjustCamera(.15,0);
    else if(action==='up')adjustCamera(0,-.15);else if(action==='down')adjustCamera(0,.15);
    else if(action==='in')zoomCamera(.8);else if(action==='out')zoomCamera(1.25);else if(action==='pan-left')pan(45,0);else if(action==='pan-right')pan(-45,0);else if(action==='pan-up')pan(0,45);else if(action==='pan-down')pan(0,-45);
  }});
  reset.addEventListener('click',()=>{if(avatarPosition)setMode('rear');else initial();invalidate();});
  document.querySelector('#gpu').textContent='WebGPU · local GPU';
  input.disabled=false;
  sampleButton.disabled=false;
  widthInput.disabled=false;
  input.addEventListener('change',async()=>{
    const file=input.files[0]; if(!file)return;
    input.disabled=true; sampleButton.disabled=true; widthInput.disabled=true;
    try {
      const {width,height}=dimensions(file.size,widthInput.value);
      status.textContent='Decoding local terrain…';
      const bytes=await file.arrayBuffer();
      if(!alive)return;
      clearAssets();liveHome=null;avatarPosition=null;objectBuffer?.destroy();objectBuffer=null;objectCount=0;waterBuffer?.destroy();waterBuffer=null;waterCount=0;document.querySelector('#objects').textContent='Offline';
      loadTerrain(core,bytes,width,height);
      uploadScene(file.name);
      status.textContent='Local R32 terrain loaded. No file was uploaded.';
      invalidate();
    } catch(error) { status.textContent=error.message; }
    finally { input.value=''; if(alive){input.disabled=false; sampleButton.disabled=false; widthInput.disabled=false;} }
  });
  sampleButton.addEventListener('click',()=>{try{showFixture();invalidate();}catch(e){status.textContent=e.message;}});
  reset.disabled=false;
  updateEnvironmentLabel();
  const liveReady=await activateLive(core,{viewState,uploadScene,uploadObjects,uploadNeighborTerrain,removeNeighborTerrain,setWater,setNeighborWater,removeNeighborWater,setEnvironment,setDefaultEnvironment,environmentSettings,setTexture,setTextureDemand,canAdmitTexture,textureStats,setTerrainTextures,focusPosition,trackPosition,workspace,heading:()=>avatarHeading,turnAvatar,recenterOnMovement,invalidate,setOfflineControls(enabled){input.disabled=!enabled;sampleButton.disabled=!enabled;widthInput.disabled=!enabled;},clearScene(){clearAssets();buffer?.destroy();buffer=null;count=0;objectBuffer?.destroy();objectBuffer=null;objectCount=0;waterBuffer?.destroy();waterBuffer=null;waterCount=0;liveHome=null;avatarPosition=null;document.querySelector('#object-summary').textContent='Waiting for objects';document.querySelector('#objects').textContent='Waiting for objects';document.querySelector('#status').textContent='Receiving real world data from the simulator.';document.querySelector('#source').textContent='Waiting for live terrain';document.querySelector('#geometry').textContent='Waiting for packets';document.querySelector('#elevation').textContent='Pending';document.querySelector('#region').textContent='Pending';invalidate();}});
  if(!liveReady)showFixture();
  invalidate();
  document.querySelector('#boot-layer').hidden=true;
}
start().catch(error=>{alive=false;status.textContent=error.message;document.querySelector('#boot-status').textContent=error.message;console.error(error);});








