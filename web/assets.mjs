// Binary LLSD mesh layout reference: public Aurora aurora-assets/src/mesh.rs,
// Firestorm LLMeshHeader / LLVolume. Independent bounded browser decoder.
const MAX=32*1024*1024;
const decoder=new TextDecoder();
class LLSD {
 constructor(bytes){this.b=bytes;this.i=0;this.v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);this.nodes=0;
   if(bytes[0]===60){const end=bytes.indexOf(10);if(end<0||end>80||!decoder.decode(bytes.subarray(0,end)).toLowerCase().includes('llsd/binary'))throw Error('Unsupported mesh header');this.i=end+1;}}
 take(n){if(n<0||this.i+n>this.b.length)throw Error('Truncated LLSD');const out=this.b.subarray(this.i,this.i+n);this.i+=n;return out;}
 byte(){return this.take(1)[0];} int(){const i=this.i;this.take(4);return this.v.getInt32(i,false);}
 real(){const i=this.i;this.take(8);return this.v.getFloat64(i,false);}
 sized(){const n=this.int();return this.take(n);}
 value(depth=0){if(depth>32||++this.nodes>100000)throw Error('Excess LLSD');const tag=String.fromCharCode(this.byte());
  switch(tag){
   case '!':return null;case '0':return false;case '1':return true;case 'i':return this.int();case 'r':case 'd':return this.real();
   case 'u':return this.take(16);case 's':case 'l':return decoder.decode(this.sized());case 'b':return this.sized();
   case '[':{const n=this.int();if(n<0||n>65536)throw Error('Invalid array');const a=[];for(let j=0;j<n;j++)a.push(this.value(depth+1));if(this.byte()!==93)throw Error('Invalid array end');return a;}
   case '{':{const n=this.int();if(n<0||n>4096)throw Error('Invalid map');const m=Object.create(null);for(let j=0;j<n;j++){if(this.byte()!==107)throw Error('Invalid key');const k=decoder.decode(this.sized());m[k]=this.value(depth+1);}if(this.byte()!==125)throw Error('Invalid map end');return m;}
   default:throw Error('Unsupported LLSD field');
  }
 }
}
async function inflate(bytes){const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));const reader=stream.getReader();let size=0;const chunks=[];try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>MAX)throw Error('Mesh LOD too large');chunks.push(value);}const out=new Uint8Array(size);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}return out;}finally{await reader.cancel().catch(()=>{});}}
function unpack(data,n,domain,defaults){
 if(!(data instanceof Uint8Array)||data.length%(n*2))throw Error('Invalid mesh component stream');
 const lo=domain?.Min??defaults[0],hi=domain?.Max??defaults[1];
 if(!Array.isArray(lo)||!Array.isArray(hi)||lo.length!==n||hi.length!==n||![...lo,...hi].every(x=>Number.isFinite(x)&&Math.abs(x)<10000))throw Error('Invalid mesh domain');
 const v=new DataView(data.buffer,data.byteOffset,data.byteLength),out=new Float32Array(data.length/2);
 for(let i=0;i<out.length;i++)out[i]=lo[i%n]+v.getUint16(i*2,true)/65535*(hi[i%n]-lo[i%n]);return out;
}
export async function decodeMesh(bytes){
 const head=new LLSD(bytes),header=head.value(),levels=[];let lastError;
 for(const lod of ['high_lod','medium_lod','low_lod','lowest_lod']){
  const info=header?.[lod];if(!info||!Number.isInteger(info.offset)||!Number.isInteger(info.size)||info.offset<0||info.size<=0)continue;
  const start=head.i+info.offset,end=start+info.size;if(end>bytes.length)continue;
  try{const raw=await inflate(bytes.subarray(start,end)),faces=new LLSD(raw).value();
  if(!Array.isArray(faces)||faces.length>255)throw Error('Invalid mesh face count');
  let triangles=0;
  const result=faces.map(face=>{
   if(face.NoGeometry)return null;
   const positions=unpack(face.Position,3,face.PositionDomain,[[-.5,-.5,-.5],[.5,.5,.5]]);
   const count=positions.length/3;if(count>65536)throw Error('Mesh vertex limit');
   const normals=face.Normal?unpack(face.Normal,3,face.NormalDomain,[[-1,-1,-1],[1,1,1]]):null;
   if(normals&&normals.length!==count*3)throw Error('Invalid mesh normal count');
   const uv=face.TexCoord0?unpack(face.TexCoord0,2,face.TexCoord0Domain,[[0,0],[1,1]]):new Float32Array(count*2);
   if(uv.length!==count*2)throw Error('Invalid mesh UV count');
   const b=face.TriangleList;if(!(b instanceof Uint8Array)||b.length%6)throw Error('Invalid mesh triangle list');
   triangles+=b.length/6;if(triangles>180000)throw Error('Mesh triangle limit');
   const v=new DataView(b.buffer,b.byteOffset,b.byteLength),indices=new Uint16Array(b.length/2);
   for(let i=0;i<indices.length;i++){indices[i]=v.getUint16(i*2,true);if(indices[i]>=count)throw Error('Invalid mesh index');}
   return {positions,normals,uv,indices};
  });
  if(triangles)levels.push({faces:result,lod,triangles});
  }catch(error){lastError=error;}
 }
 if(!levels.length)throw lastError??Error('Mesh contains no supported LOD');
 return {...levels[0],alternatives:levels.slice(1),rigged:!!header.skin?.size};
}

export class AssetLoader {
 constructor(auth,onChange,onTexture,concurrency=4){this.auth=auth;this.onChange=onChange;this.onTexture=onTexture;this.concurrency=Math.max(1,Math.min(4,concurrency));this.meshBytes=0;this.sculptBytes=0;this.meshes=new Map();this.sculpts=new Map();this.textures=new Map();this.queue=new Map();this.pending=new Set();this.active=0;this.closed=false;this.failures=0;this.ready=false;this.abort=new AbortController();this.scheduled=false;this.frame=0;this.inflight=new Map();this.desired=new Map();this.retrying=new Map();this.retried=new Set();this.pauseUntil=0;this.pauseTimer=0;this.busyCount=0;this.failureTypes=new Map();}
 request(kind,id,priority=0){
   if(!this.ready||this.closed||!/^[a-f0-9]{32}$/.test(id)||/^0+$/.test(id))return;
   const map=kind==='mesh'?this.meshes:kind==='sculpt'?this.sculpts:this.textures,key=kind+id;
   this.desired.set(key,{kind,id,priority});if(this.retrying.has(key))return;
   if(map.has(id))return;
   const queued=this.queue.get(key);
   if(queued){queued.priority=queued.frame===this.frame?Math.min(queued.priority,priority):priority;queued.frame=this.frame;return;}
   if(this.pending.has(key)||this.pending.size>=2048||map.size+this.pending.size>=3072)return;
   this.pending.add(key);this.queue.set(key,{kind,id,key,priority,frame:this.frame});
   this.schedule();
 }
 beginFrame(){this.frame++;this.desired.clear();for(const key of this.queue.keys())this.pending.delete(key);this.queue.clear();}
 endFrame(){for(const [key,item] of this.queue){if(item.frame!==this.frame){this.queue.delete(key);this.pending.delete(key);}}this.schedule();}
 schedule(){if(this.scheduled||this.closed)return;this.scheduled=true;queueMicrotask(()=>{this.scheduled=false;this.pump();});}
 pump(){
   if(performance.now()<this.pauseUntil){if(!this.pauseTimer)this.pauseTimer=setTimeout(()=>{this.pauseTimer=0;this.schedule();},Math.max(1,this.pauseUntil-performance.now()));return;}
   while(!this.closed&&this.active<this.concurrency&&this.queue.size){
     let next,mesh,texture;for(const item of this.queue.values()){if(!next||item.priority<next.priority)next=item;if(item.kind!=='texture'&&(!mesh||item.priority<mesh.priority))mesh=item;if(item.kind==='texture'&&(!texture||item.priority<texture.priority))texture=item;}
     const kinds=[...this.inflight.keys()];
     if(next.priority>-1000&&this.active){if(mesh&&!kinds.some(k=>k.startsWith('mesh')||k.startsWith('sculpt')))next=mesh;else if(texture&&!kinds.some(k=>k.startsWith('texture')))next=texture;}
     const {kind,id,key}=next;this.queue.delete(key);this.active++;this.inflight.set(key,performance.now());
     this.fetch(kind,id).catch(error=>{if(!this.closed){
       if(error.busy){this.busyCount++;this.pauseUntil=Math.max(this.pauseUntil,performance.now()+1200);const want=this.desired.get(key);if(want)this.queue.set(key,{...want,key,frame:this.frame});}
       else if(error.retryable&&!this.retried.has(key)){this.retried.add(key);this.retrying.set(key,setTimeout(()=>{this.retrying.delete(key);const want=this.desired.get(key);if(want&&!this.closed)this.request(want.kind,want.id,want.priority);},5000));}
       else{(kind==='mesh'?this.meshes:kind==='sculpt'?this.sculpts:this.textures).set(id,null);this.failures++;const reason=kind+' '+(error.status?'HTTP '+error.status:error.message?.includes('budget')?'local budget':'decode/transport');this.failureTypes.set(reason,(this.failureTypes.get(reason)??0)+1);}
     }}).finally(()=>{
       this.active--;this.inflight.delete(key);if(!this.queue.has(key))this.pending.delete(key);
       if(!this.closed){if(!this.retrying.has(key)&&!this.queue.has(key))this.onChange(kind,id);this.schedule();}
     });
   }
 }
 async fetch(kind,id){
   let response;
   try{response=await fetch('./api/asset/'+kind+'/'+id,{headers:this.auth,cache:'no-store',signal:AbortSignal.any([this.abort.signal,AbortSignal.timeout(90000)])});}
   catch(error){const failure=Error(String(error.message??error));failure.retryable=true;throw failure;}
   if(!response.ok){const error=Error('Asset fetch failed: '+response.status);error.status=response.status;error.busy=response.status===503;error.retryable=[502,504].includes(response.status);throw error;}
   if(kind==='mesh'){
     const data=await decodeMesh(new Uint8Array(await response.arrayBuffer()));if(!this.closed){const bytes=[data,...data.alternatives].reduce((total,level)=>total+level.faces.reduce((sum,f)=>sum+(f?f.positions.byteLength+(f.normals?.byteLength??0)+f.uv.byteLength+f.indices.byteLength:0),0),0);if(this.meshBytes+bytes>128*1024*1024)throw Error('Local mesh budget reached');this.meshBytes+=bytes;this.meshes.set(id,data);}
   }else if(kind==='sculpt'){
     const bitmap=await createImageBitmap(await response.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
     try{if(!this.closed){const ratio=Math.min(1,128/Math.max(bitmap.width,bitmap.height)),w=Math.max(2,Math.round(bitmap.width*ratio)),h=Math.max(2,Math.round(bitmap.height*ratio)),canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingEnabled=false;ctx.drawImage(bitmap,0,0,w,h);if(this.sculptBytes+w*h*4>32*1024*1024)throw Error('Local sculpt map budget reached');this.sculptBytes+=w*h*4;this.sculpts.set(id,{width:w,height:h,pixels:ctx.getImageData(0,0,w,h).data});}}finally{bitmap.close();}
   }else{
     const bitmap=await createImageBitmap(await response.blob());
     try{if(!this.closed){const evicted=await this.onTexture(id,bitmap,response.headers.get("X-Texture-Alpha")!=="opaque",this.desired.get("texture"+id)?.priority??100);if(!this.closed){for(const old of evicted??[])this.textures.delete(old);this.textures.set(id,true);}}}finally{bitmap.close();}
   }
 }
 stop(){this.closed=true;clearTimeout(this.pauseTimer);this.abort.abort();this.queue.clear();this.pending.clear();this.inflight.clear();for(const timer of this.retrying.values())clearTimeout(timer);this.retrying.clear();this.desired.clear();this.sculpts.clear();this.meshes.clear();this.textures.clear();}
}


