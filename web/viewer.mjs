import { multiply, lookAt, perspective } from './math.mjs';
import { dimensions, loadTerrain, sceneData } from './terrain.mjs';
import { activateLive } from './live.mjs';
import { initWorkspace } from './workspace.mjs';

const canvas = document.querySelector('#scene');
const status = document.querySelector('#status');
const reset = document.querySelector('#reset');
const camera = { yaw: 0.75, pitch: 0.42, distance: 18, target: [0, 0, 0] };
let home={distance:18,target:[0,0,0]};
const initial = () => Object.assign(camera, {yaw:0.75, pitch:0.65, distance:home.distance, target:[...home.target]});
let alive = true;

async function start() {
  if (!window.isSecureContext || !navigator.gpu) throw new Error('WebGPU is unavailable. Use a compatible browser on HTTPS or localhost.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('No compatible WebGPU adapter was found.');
  const device = await adapter.requestDevice();
  device.lost.then(info => { alive = false; reset.disabled = true; document.querySelector('#file').disabled=true; document.querySelector('#sample').disabled=true; status.textContent = 'GPU device lost: ' + info.message + '. Reload to retry.'; });
  device.addEventListener('uncapturederror', event => { alive=false; reset.disabled=true; document.querySelector('#file').disabled=true; document.querySelector('#sample').disabled=true; status.textContent = 'WebGPU error: ' + event.error.message; });
  const result = await fetch('./eclipse_core.wasm');
  if (!result.ok) throw new Error('WebAssembly module missing. Build the project first.');
  const { instance } = await WebAssembly.instantiate(await result.arrayBuffer());
  const core = instance.exports;
  let count=0, buffer, span=64, objectBuffer, objectCount=0, waterBuffer, waterCount=0, liveHome=null;
  const makeBuffer=(vertices)=>{if(!vertices.length)return null;const b=device.createBuffer({size:vertices.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});device.queue.writeBuffer(b,0,vertices);return b;};
  function uploadObjects(result){objectBuffer?.destroy();objectBuffer=makeBuffer(result.vertices);objectCount=result.vertices.length/6;document.querySelector('#object-summary').textContent=result.rendered+' entities drawn · '+result.proxies+' bounds';document.querySelector('#objects').textContent=result.rendered+' drawn · '+result.proxies+' bounds · '+result.avatars+' avatars detected · '+result.skipped+' skipped'+(result.errors?' · '+result.errors+' decode errors':'');invalidate();}
  function setWater(w,h,y){waterBuffer?.destroy();waterBuffer=null;waterCount=0;if(!Number.isFinite(y))return;const a=(w-1)/2,b=(h-1)/2,c=[.12,.43,.58],p=[[-a,y,-b],[a,y,-b],[a,y,b],[-a,y,b]];waterBuffer=makeBuffer(new Float32Array([0,1,2,0,2,3].flatMap(i=>[...p[i],...c])));waterCount=6;invalidate();}
  function focusPosition(pos,w,h){liveHome={distance:18,target:[pos[0]-(w-1)/2,pos[2]+1,(h-1)/2-pos[1]]};home=liveHome;initial();invalidate();}
  function focusObject(pos,w,h){camera.target=[pos[0]-(w-1)/2,pos[2]+1,(h-1)/2-pos[1]];camera.distance=18;invalidate();}
  function trackPosition(pos,w,h,follow){liveHome={distance:18,target:[pos[0]-(w-1)/2,pos[2]+1,(h-1)/2-pos[1]]};home=liveHome;if(follow&&document.querySelector('#follow-avatar').checked){camera.target=[...liveHome.target];invalidate();}}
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
    if(reframe)initial();
    document.querySelector('#source').textContent=source;
    document.querySelector('#region').textContent=data.width+' × '+data.height+' m';
    document.querySelector('#geometry').textContent=(count/3).toLocaleString()+' triangles · Rust/WASM';
    document.querySelector('#elevation').textContent=data.min.toFixed(1)+' to '+data.max.toFixed(1)+' m';
  }
  function showFixture() {
    liveHome=null;objectBuffer?.destroy();objectBuffer=null;objectCount=0;waterBuffer?.destroy();waterBuffer=null;waterCount=0;document.querySelector('#objects').textContent='Offline';
    if (!core.scene_load_fixture()) throw Error('Protocol fixture decode failed.');
    uploadScene('Synthetic LayerData protocol fixture');
    status.textContent='Terrain decoded in the browser. Open an R32 file to view your own region.';
  }
  showFixture();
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
  const waterPipeline=await device.createRenderPipelineAsync({layout:worldLayout,vertex:{module:shader,entryPoint:'vs',buffers:[{arrayStride:24,attributes:[{shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x3'}]}]},fragment:{module:shader,entryPoint:'water',targets:[{format,blend:{color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}}}]},primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'less'}});
  const skyShader=device.createShaderModule({code:`@vertex fn vs(@builtin(vertex_index) n:u32)->@builtin(position) vec4f {let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));return vec4f(p[n],0.99999,1);}@fragment fn fs(@builtin(position) p:vec4f)->@location(0) vec4f {let t=clamp(p.y/900.0,0.0,1.0);return vec4f(mix(vec3f(.30,.53,.76),vec3f(.72,.83,.88),t),1);}`});
  const skyPipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:skyShader,entryPoint:'vs'},fragment:{module:skyShader,entryPoint:'fs',targets:[{format}]},depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'always'}});
  let depth, width=0, height=0;
  let scheduled=false;
  function draw() {
    scheduled=false;
    if (!alive) return;
    const dpr=Math.min(window.devicePixelRatio || 1,2)*Number(document.querySelector('#render-scale').value);
    const w=Math.min(device.limits.maxTextureDimension2D,Math.max(1,Math.round(canvas.clientWidth*dpr)));
    const h=Math.min(device.limits.maxTextureDimension2D,Math.max(1,Math.round(canvas.clientHeight*dpr)));
    if (w!==width || h!==height) {
      width=w; height=h; canvas.width=w; canvas.height=h; depth?.destroy();
      depth=device.createTexture({size:[w,h],format:'depth24plus',usage:GPUTextureUsage.RENDER_ATTACHMENT});
    }
    const {yaw,pitch,distance,target}=camera;
    const eye=[target[0]+distance*Math.cos(pitch)*Math.sin(yaw),target[1]+distance*Math.sin(pitch),target[2]+distance*Math.cos(pitch)*Math.cos(yaw)];
    device.queue.writeBuffer(uniforms,0,multiply(perspective(Math.PI/3,width/height,Math.max(0.1,camera.distance/10000),Math.max(1000,camera.distance+span*4)),lookAt(eye,target)));
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginRenderPass({
      colorAttachments:[{view:context.getCurrentTexture().createView(),clearValue:{r:0.075,g:0.105,b:0.16,a:1},loadOp:'clear',storeOp:'store'}],
      depthStencilAttachment:{view:depth.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}
    });
    pass.setPipeline(skyPipeline);pass.draw(3);
    pass.setPipeline(pipeline);pass.setBindGroup(0,binding);
    if(buffer&&count){pass.setVertexBuffer(0,buffer);pass.draw(count);}
    if(objectBuffer&&objectCount){pass.setVertexBuffer(0,objectBuffer);pass.draw(objectCount);}
    if(waterBuffer&&waterCount&&document.querySelector('#water-visible').checked){pass.setPipeline(waterPipeline);pass.setBindGroup(0,binding);pass.setVertexBuffer(0,waterBuffer);pass.draw(waterCount);}pass.end();
    device.queue.submit([encoder.finish()]);
  }
  function invalidate(){ if (!scheduled && alive) {scheduled=true;requestAnimationFrame(draw);} }
  new ResizeObserver(invalidate).observe(canvas);
  let pointer=null;
  canvas.addEventListener('pointerdown', e=>{if(pointer!==null)return;pointer=e.pointerId;canvas.setPointerCapture(pointer);canvas.focus();});
  canvas.addEventListener('pointermove',e=>{if(pointer!==e.pointerId)return;const speed=Number(document.querySelector('#camera-sensitivity').value)/1000;camera.yaw-=e.movementX*speed;camera.pitch=Math.max(0.1,Math.min(1.45,camera.pitch+e.movementY*speed));invalidate();});
  for(const name of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(name,e=>{if(pointer===e.pointerId)pointer=null;});
  canvas.addEventListener('wheel',e=>{e.preventDefault();camera.distance=Math.max(3,Math.min(span*6,camera.distance*Math.exp(e.deltaY*0.001)));invalidate();},{passive:false});
  canvas.addEventListener('keydown',e=>{const step=Math.max(0.4,camera.distance*0.025);const moves={ArrowUp:[0,-step],ArrowDown:[0,step],ArrowLeft:[-step,0],ArrowRight:[step,0]};if(!moves[e.key])return;e.preventDefault();camera.target[0]+=moves[e.key][0];camera.target[2]+=moves[e.key][1];invalidate();});
  document.querySelector('#water-visible').addEventListener('change',invalidate);
  document.querySelector('#overview').addEventListener('click',()=>{camera.target=[0,20,0];camera.distance=span*1.5;invalidate();});
  document.querySelector('#render-scale').addEventListener('change',invalidate);
  const workspace=initWorkspace({focusObject,moveCamera(action){if(action==='left')camera.yaw-=.15;else if(action==='right')camera.yaw+=.15;else if(action==='up')camera.pitch=Math.min(1.45,camera.pitch+.15);else if(action==='in')camera.distance=Math.max(3,camera.distance*.8);else if(action==='out')camera.distance=Math.min(span*6,camera.distance*1.25);invalidate();}});
  reset.addEventListener('click',()=>{initial();invalidate();});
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
      liveHome=null;objectBuffer?.destroy();objectBuffer=null;objectCount=0;waterBuffer?.destroy();waterBuffer=null;waterCount=0;document.querySelector('#objects').textContent='Offline';
      loadTerrain(core,bytes,width,height);
      uploadScene(file.name);
      status.textContent='Local R32 terrain loaded. No file was uploaded.';
      invalidate();
    } catch(error) { status.textContent=error.message; }
    finally { input.value=''; if(alive){input.disabled=false; sampleButton.disabled=false; widthInput.disabled=false;} }
  });
  sampleButton.addEventListener('click',()=>{try{showFixture();invalidate();}catch(e){status.textContent=e.message;}});
  reset.disabled=false;
  invalidate();
  activateLive(core,{uploadScene,uploadObjects,setWater,focusPosition,trackPosition,workspace,heading:()=>Math.atan2(Math.cos(camera.yaw),-Math.sin(camera.yaw)),invalidate,setOfflineControls(enabled){input.disabled=!enabled;sampleButton.disabled=!enabled;widthInput.disabled=!enabled;},clearScene(){buffer?.destroy();buffer=null;count=0;objectBuffer?.destroy();objectBuffer=null;objectCount=0;waterBuffer?.destroy();waterBuffer=null;waterCount=0;liveHome=null;document.querySelector('#object-summary').textContent='Waiting for objects';document.querySelector('#objects').textContent='Waiting for objects';document.querySelector('#status').textContent='Receiving real world data from the simulator.';document.querySelector('#source').textContent='Waiting for live terrain';document.querySelector('#geometry').textContent='Waiting for packets';document.querySelector('#elevation').textContent='Pending';document.querySelector('#region').textContent='Pending';invalidate();}});
}
start().catch(error=>{alive=false;status.textContent=error.message;console.error(error);});
