import {MeshDecoder} from './mesh-client.mjs';
import {packMesh,unpackMesh} from './mesh-cache.mjs';
import {LocalAssetCache} from './asset-cache.mjs';
import {TextureDecoder} from './texture-client.mjs';
import {packDecoded,unpackDecoded,desiredEdge} from './decoded-cache.mjs';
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
async function inflate(bytes,limit=MAX){const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));const reader=stream.getReader();let size=0;const chunks=[];try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error('Compressed asset too large');chunks.push(value);}const out=new Uint8Array(size);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}return out;}finally{await reader.cancel().catch(()=>{});}}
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

// Read-only legacy RenderMaterials, and the LLSD binary GLTF 2.0
// envelope written by Firestorm's LLMaterialEditor. No external image URLs.
const MATERIAL_LIMIT=256*1024;
const matUuid=v=>{
 const id=v instanceof Uint8Array&&v.length===16?[...v].map(x=>x.toString(16).padStart(2,'0')).join(''):typeof v==='string'?v.replace(/-/g,'').toLowerCase():'';
 if(!/^[a-f0-9]{32}$/.test(id))throw Error('Invalid material texture UUID');
 return /^0+$/.test(id)?'':id;
};
const finite=(v,fallback,lo=0,hi=1)=>v===undefined?fallback:typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi?v:(()=>{throw Error('Invalid material factor');})();
function vector(v,len,fallback,lo=0,hi=1){
 if(v===undefined)return fallback.slice();
 if(!Array.isArray(v)||v.length!==len)throw Error('Invalid material vector');
 return v.map(x=>finite(x,0,lo,hi));
}
function readMaterialLLSD(bytes,allowTerminator=false){if(bytes.length>MATERIAL_LIMIT)throw Error('Material too large');const r=new LLSD(bytes),value=r.value();if(r.i!==bytes.length&&!(allowTerminator&&r.i+1===bytes.length&&bytes[r.i]===0))throw Error('Trailing material data');return value;}
export async function decodeLegacyMaterial(bytes,id){
 if(bytes.length>MATERIAL_LIMIT)throw Error('Compressed material too large');
 const values=readMaterialLLSD(await inflate(bytes,MATERIAL_LIMIT));
 if(!Array.isArray(values)||values.length!==1||matUuid(values[0]?.ID)!==id)throw Error('Material unavailable or response UUID mismatch');
 const m=values[0].Material;if(!m||typeof m!=='object'||Array.isArray(m))throw Error('Invalid legacy material');
 const mode=finite(m.DiffuseAlphaMode,1,0,3);if(!Number.isInteger(mode))throw Error('Invalid alpha mode');
 const map=prefix=>({id:matUuid(m[prefix+'Map']),offset:[finite(m[prefix+'OffsetX'],0,-1000000,1000000)/10000,finite(m[prefix+'OffsetY'],0,-1000000,1000000)/10000],scale:[finite(m[prefix+'RepeatX'],10000,-1000000,1000000)/10000,finite(m[prefix+'RepeatY'],10000,-1000000,1000000)/10000],rotation:finite(m[prefix+'Rotation'],0,-1000000,1000000)/10000});
 return {kind:'legacy',mode,cutoff:finite(m.AlphaMaskCutoff,0,0,255)/255,normal:map('Norm'),specular:map('Spec'),specularColor:vector(m.SpecColor,4,[255,255,255,255],0,255).map(x=>x/255),specularExponent:finite(m.SpecExp,51,0,255)/255,environment:finite(m.EnvIntensity,0,0,255)/255};
}
export function decodePbrMaterial(bytes){
 // Firestorm/OpenSim material assets may include one C-string NUL terminator.
 const e=readMaterialLLSD(bytes,true);
 if(!e||!['1.0','1.1'].includes(e.version)||e.type!=='GLTF 2.0'||typeof e.data!=='string')throw Error('Invalid glTF material envelope');
 const g=JSON.parse(e.data),m=g.materials?.[0];
 if(g.asset?.version!=='2.0'||!Array.isArray(g.materials)||g.materials.length!==1||!m||typeof m!=='object')throw Error('Invalid glTF material');
 const p=m.pbrMetallicRoughness??{};
 function map(info){
  if(info===undefined)return null;
  if(!info||!Number.isInteger(info.index)||info.index<0||!Array.isArray(g.textures)||!Array.isArray(g.images))throw Error('Invalid glTF texture reference');
  const i=g.textures[info.index]?.source;
  if(!Number.isInteger(i)||i<0)throw Error('Invalid glTF image index');
  const id=matUuid(g.images[i]?.uri),t=info.extensions?.KHR_texture_transform??{};
  if((t.texCoord??info.texCoord??0)!==0)throw Error('Unsupported glTF UV channel');
  return {id,offset:vector(t.offset,2,[0,0],-10000,10000),scale:vector(t.scale,2,[1,1],-10000,10000),rotation:finite(t.rotation,0,-10000,10000)};
 }
 const mode=m.alphaMode??'OPAQUE';if(!['OPAQUE','MASK','BLEND'].includes(mode))throw Error('Invalid glTF alpha mode');
 return {kind:'pbr',mode,cutoff:finite(m.alphaCutoff,.5),baseColor:vector(p.baseColorFactor,4,[1,1,1,1]),base:map(p.baseColorTexture),metallic:finite(p.metallicFactor,1),roughness:finite(p.roughnessFactor,1),metallicRoughness:map(p.metallicRoughnessTexture),normal:map(m.normalTexture),normalScale:finite(m.normalTexture?.scale,1,-100,100),occlusion:map(m.occlusionTexture),occlusionStrength:finite(m.occlusionTexture?.strength,1),emissive:map(m.emissiveTexture),emissiveFactor:vector(m.emissiveFactor,3,[0,0,0]),doubleSided:m.doubleSided===true};
}

export class AssetLoader {
 constructor(auth,onChange,onTexture,concurrency=4,rawTextures=false,cacheScope=null,settings={}){this.disk=rawTextures&&cacheScope&&typeof indexedDB!=='undefined'?new LocalAssetCache(cacheScope,settings.cacheMiB):null;this.rawTextures=rawTextures;this.geometryAbsentFrames=new Map();this.geometryRepairs=new Set();this.geometryRepairCount=0;this.meshDecoder=typeof Worker!=='undefined'?new MeshDecoder((globalThis.navigator?.hardwareConcurrency??2)>=6?2:1):null;this.decoder=rawTextures?new TextureDecoder(settings.workers):null;this.auth=auth;this.onChange=onChange;this.onTexture=onTexture;this.concurrency=Math.max(1,Math.min(rawTextures?10:4,concurrency));this.maxConcurrency=this.concurrency;this.networkBackoffUntil=0;this.networkSuccesses=0;this.meshBytes=0;this.sculptBytes=0;this.materialBytes=0;this.resident=new Map();this.localDeferred=new Set();this.deferredRequirements=new Map();this.settings=settings;this.negative=new Map();this.lastDemand=new Set();this.meshes=new Map();this.sculpts=new Map();this.textures=new Map();this.dataTextures=new Map();this.legacy=new Map();this.pbr=new Map();this.queue=new Map();this.pending=new Set();this.active=0;this.closed=false;this.failures=0;this.ready=false;this.abort=new AbortController();this.scheduled=false;this.frame=0;this.inflight=new Map();this.desired=new Map();this.requestedSince=new Map();this.retrying=new Map();this.retried=new Set();this.pauseUntil=0;this.pauseTimer=0;this.busyCount=0;this.failureTypes=new Map();this.bodyMs=0;this.bodyCount=0;this.materialDecodeMs=0;this.materialDecodeCount=0;this.jobLimit=this.concurrency+(rawTextures?this.decoder.lanes.length*2:0);this.networkActive=0;this.networkGeometry=0;this.networkWait=[];this.rawInflight=new Map();this.rawMemory=new Map();this.rawPersisted=new Set();this.rawReuse=0;this.rawBytes=0;this.decodedHits=0;this.decodedMeshHits=0;this.upgrades=0;this.upgradeCandidates=[];this.upgradeAttempts=new Map();this.upgrading=false;}
 map(kind){return kind==='mesh'?this.meshes:kind==='sculpt'?this.sculpts:kind==='legacy'?this.legacy:kind==='pbr'?this.pbr:kind==='data'?this.dataTextures:this.textures;}
 request(kind,id,priority=0,region=null){
   if(!this.ready||this.closed||!/^[a-f0-9]{32}$/.test(id)||/^0+$/.test(id))return;
   if(!['mesh','sculpt','legacy','pbr','texture','data'].includes(kind))return;
   const map=this.map(kind),key=kind+id;
   if(!this.requestedSince.has(key))this.requestedSince.set(key,performance.now());
   const previous=this.desired.get(key),failed=this.negative.get(key);
   region=/^[a-f0-9]{16}$/.test(region)?region:null;
   const untried=r=>!!(failed?.status===404&&r&&!failed.regions.has(r));
   if(previous&&((!untried(region)&&untried(previous.region))||
      (untried(region)===untried(previous.region)&&previous.priority<=priority)))region=previous.region??null;
   priority=Math.min(previous?.priority??Infinity,priority);
   this.desired.set(key,{kind,id,priority,region});
   if(untried(region)&&map.get(id)===null){map.delete(id);this.onChange(kind,id);}
   if(this.retrying.has(key)||this.localDeferred.has(key))return;
   if(map.has(id))return;
   const queued=this.queue.get(key);
   if(queued){queued.priority=queued.frame===this.frame?Math.min(queued.priority,priority):priority;queued.frame=this.frame;return;}
   if(this.pending.has(key)||this.pending.size>=2048)return;
   this.pending.add(key);this.queue.set(key,{kind,id,key,priority,frame:this.frame});
   this.schedule();
 }
 beginFrame(){this.frame++;this.desired.clear();}
 endFrame(){for(const [key,item] of this.queue){if(item.frame!==this.frame){this.queue.delete(key);this.pending.delete(key);}}
   const demandChanged=this.desired.size!==this.lastDemand.size||[...this.desired.keys()].some(k=>!this.lastDemand.has(k));
   for(const key of this.localDeferred){
     const want=this.desired.get(key),required=this.deferredRequirements.get(key);
     if(!want){this.localDeferred.delete(key);this.deferredRequirements.delete(key);continue;}
     let retry=demandChanged;
     if(required?.field){
       let available=required.limit-this[required.field];
       for(const [residentKey,entry] of this.resident)if(entry.field===required.field&&!this.desired.has(residentKey))available+=entry.bytes;
       retry=available>=required.bytes;
     }else if(this.settings.canAdmitTexture)retry=this.settings.canAdmitTexture(want.kind==='data'?'data:'+want.id:want.id,want.priority);
     if(retry){this.localDeferred.delete(key);this.deferredRequirements.delete(key);this.request(want.kind,want.id,want.priority,want.region);}
   }
   this.lastDemand=new Set(this.desired.keys());
   for(const key of this.requestedSince.keys())if(!this.desired.has(key))this.requestedSince.delete(key);
   this.schedule();
 }
 // Resident budgets, not lifetime asset quotas. Only evict resources outside
 // the current demand set; notify the scene worker to actually release memory.
 storeResident(kind,id,data,bytes){
   const field=kind==='mesh'?'meshBytes':kind==='sculpt'?'sculptBytes':'materialBytes';
   const limit=kind==='mesh'?128*1024*1024:32*1024*1024;
   const budgetError=()=>Object.assign(Error('Local '+kind+' budget reached'),{requirement:{field,limit,bytes}});
   if(bytes>limit)throw budgetError();
   if(this[field]+bytes>limit){
     for(const [key,entry] of this.resident){
       if(entry.field!==field||this.desired.has(key))continue;
       this.resident.delete(key);this[field]-=entry.bytes;this.map(entry.kind).delete(entry.id);this.onChange(entry.kind,entry.id);
       if(this[field]+bytes<=limit)break;
     }
   }
   if(this[field]+bytes>limit)throw budgetError();
   this[field]+=bytes;this.resident.set(kind+id,{kind,id,bytes,field});this.map(kind).set(id,data);
 }
 // The worker is the owner of transferred mesh/sculpt buffers. If two
 // successive scene snapshots still report a resident ID as absent, rehydrate
 // once via the usual cache/network path; never repeatedly transfer detached data.
 reconcileGeometry(meshIds=[],sculptIds=[]){
   const next=new Map(),counts={queued:0,active:0,retry:0,deferred:0,unavailable:0,residentMissing:0,notDemanded:0,untracked:0,repaired:0};
   for(const [kind,ids] of [['mesh',meshIds],['sculpt',sculptIds]])for(const [id,n] of ids){
     const key=kind+id,map=this.map(kind),value=map.get(id),want=this.desired.get(key);
     if(this.inflight.has(key)){counts.active+=n;continue;}
     if(this.pending.has(key)){counts.queued+=n;continue;}
     if(this.retrying.has(key)){counts.retry+=n;continue;}
     if(this.localDeferred.has(key)){counts.deferred+=n;continue;}
     if(map.has(id)&&!value){counts.unavailable+=n;continue;}
     if(value){
       counts.residentMissing+=n;
       if(!want)continue;
       next.set(key,value);
       if(this.geometryAbsentFrames.get(key)!==value||this.geometryRepairs.has(key))continue;
       this.geometryRepairs.add(key);this.geometryRepairCount++;counts.repaired+=n;
       const entry=this.resident.get(key);if(entry){this.resident.delete(key);this[entry.field]-=entry.bytes;}
       map.delete(id);this.onChange(kind,id);this.request(kind,id,want.priority,want.region);
       continue;
     }
     if(!want)counts.notDemanded+=n;
     else{counts.untracked+=n;this.request(kind,id,want.priority,want.region);}
   }
   this.geometryAbsentFrames=next;
   return counts;
 }
 rememberFailure(kind,id,status,region){
   const key=kind+id;this.map(kind).set(id,null);const regions=this.negative.get(key)?.regions??new Set();regions.add(region??null);this.negative.set(key,{kind,id,status,regions});
   while(this.negative.size>1024){const old=this.negative.keys().next().value,entry=this.negative.get(old);this.negative.delete(old);this.map(entry.kind).delete(entry.id);this.onChange(entry.kind,entry.id);}
 }

 score(item,now=performance.now()){return item.priority-Math.min(120,Math.max(0,now-(this.requestedSince.get(item.key??item.kind+item.id)??now))*0.003);}
 refill(){
   if(this.queue.size>this.concurrency)return;
   const missing=[];
   for(const [key,item] of this.desired){
     if(!this.pending.has(key)&&!this.retrying.has(key)&&!this.localDeferred.has(key)&&!this.map(item.kind).has(item.id))missing.push(item);
   }
   const now=performance.now();missing.sort((a,b)=>this.score(a,now)-this.score(b,now));
   for(const item of missing.slice(0,Math.max(0,2048-this.pending.size))){
     const key=item.kind+item.id;this.pending.add(key);this.queue.set(key,{...item,key,frame:this.frame});
   }
 }
 schedule(){if(this.scheduled||this.closed)return;this.scheduled=true;queueMicrotask(()=>{this.scheduled=false;this.pump();});}
 pump(){
   if(performance.now()<this.pauseUntil){if(!this.pauseTimer)this.pauseTimer=setTimeout(()=>{this.pauseTimer=0;this.schedule();},Math.max(1,this.pauseUntil-performance.now()));return;}
   if(!this.closed&&this.active<this.jobLimit)this.refill();
   while(!this.closed&&this.active<this.jobLimit&&this.queue.size){
     let next,geometry,base,material;const now=performance.now(),score=item=>this.score(item,now);
     for(const item of this.queue.values()){
       if(!next||score(item)<score(next))next=item;
       if(['mesh','sculpt'].includes(item.kind)&&(!geometry||score(item)<score(geometry)))geometry=item;
       if(item.kind==='texture'&&(!base||score(item)<score(base)))base=item;
       if(['legacy','pbr'].includes(item.kind)&&(!material||score(item)<score(material)))material=item;
     }
     const kinds=[...this.inflight.keys()];
     if(next.priority>-1000&&this.active){
       // Reserve lanes for visible base images, geometry and material metadata.
       // Normal/ORM maps must not starve the base colors.
       const bases=kinds.filter(k=>k.startsWith('texture')).length;
       const geometries=kinds.filter(k=>k.startsWith('mesh')||k.startsWith('sculpt')).length;
       const geometryTarget=this.rawTextures?Math.max(1,Math.ceil(this.concurrency*2/3)):1;
       if(geometry&&geometries<geometryTarget)next=geometry;
       else if(base&&bases<Math.min(2,this.concurrency))next=base;
       else if(material&&!kinds.some(k=>k.startsWith('pbr')||k.startsWith('legacy')))next=material;
     }
     const {kind,id,key}=next;this.queue.delete(key);this.active++;this.inflight.set(key,performance.now());
     this.fetch(kind,id).then(()=>{this.retried.delete(key);this.negative.delete(key);}).catch(error=>{if(!this.closed){
       if(error.busy){this.busyCount++;this.pauseUntil=Math.max(this.pauseUntil,performance.now()+1200);const want=this.desired.get(key);if(want)this.queue.set(key,{...want,key,frame:this.frame});}
       else if(error.retryable&&!this.retried.has(key)){this.retried.add(key);this.retrying.set(key,setTimeout(()=>{this.retrying.delete(key);const want=this.desired.get(key);if(want&&!this.closed)this.request(want.kind,want.id,want.priority,want.region);},5000));}
       else if(error.message?.includes('budget')){this.localDeferred.add(key);if(error.requirement)this.deferredRequirements.set(key,error.requirement);this.retried.delete(key);}
       else{this.rememberFailure(kind,id,error.status,error.region);this.retried.delete(key);this.failures++;const reason=kind+' '+(error.status?'HTTP '+error.status:(error.materialReason??'decode/transport'));this.failureTypes.set(reason,(this.failureTypes.get(reason)??0)+1);}
     }}).finally(()=>{
       this.active--;this.inflight.delete(key);if(!this.queue.has(key))this.pending.delete(key);
       if(!this.closed){try{if(!this.retrying.has(key)&&!this.queue.has(key))this.onChange(kind,id);}catch{this.deliveryFailures=(this.deliveryFailures??0)+1;}finally{this.schedule();}}
     });
   }
   if(!this.queue.size&&this.active<this.jobLimit&&!this.closed)this.tryUpgrade();
 }
 async readBody(response){const start=performance.now();try{return await response.arrayBuffer();}finally{this.bodyMs+=performance.now()-start;this.bodyCount++;}}
 // The HTTP admission queue must follow live demand, not the order in
 // which disk reads or decoder jobs happened to finish.
 async networkSlot(kind,id){
   if(this.closed)throw Error('Asset loader closed');
   const geometry=kind==='mesh'||kind==='sculpt';
   if(this.networkActive>=this.concurrency)await new Promise((resolve,reject)=>this.networkWait.push({kind,id,geometry,resolve,reject}));
   else{this.networkActive++;if(geometry)this.networkGeometry++;}
   if(this.closed)throw Error('Asset loader closed');
 }
 releaseNetwork(kind){
   this.networkActive--;
   if(kind==='mesh'||kind==='sculpt')this.networkGeometry--;
   if(this.closed||this.networkActive>=this.concurrency||!this.networkWait.length)return;
   const now=performance.now(),target=Math.ceil(this.concurrency*2/3);
   const other=this.networkActive-this.networkGeometry;
   const ranked=this.networkWait.map((w,index)=>({w,index,score:this.score(this.desired.get(w.kind+w.id)??{kind:w.kind,id:w.id,priority:100},now)}));
   ranked.sort((a,b)=>a.score-b.score||a.index-b.index);
   const best=ranked[0];
   let chosen=best;
   if(best.score>-1000){
     if(this.networkGeometry<target)chosen=ranked.find(v=>v.w.geometry)??best;
     else if(other<Math.max(1,this.concurrency-target))chosen=ranked.find(v=>!v.w.geometry)??best;
   }
   this.networkWait.splice(chosen.index,1);
   this.networkActive++;if(chosen.w.geometry)this.networkGeometry++;
   chosen.w.resolve();
 }
 async networkResponse(kind,id){
   let response;
   const region=this.desired.get(kind+id)?.region??null;
   try{response=await fetch('./api/asset/'+kind+'/'+id+(region?'?region='+region:''),{headers:this.auth,cache:'no-store',signal:AbortSignal.any([this.abort.signal,AbortSignal.timeout(90000)])});}
   catch(error){const failure=Error(String(error.message??error));failure.retryable=true;throw failure;}
   if(!response.ok){const error=Error('Asset fetch failed: '+response.status);error.status=response.status;error.region=region;error.busy=response.status===503;error.retryable=[502,504].includes(response.status);throw error;}
   return response;
 }
 async rawAsset(kind,id){
   const image=['texture','sculpt','data'].includes(kind),key=image?'image'+id:kind+id;
   const resident=this.rawMemory.get(key);
   if(resident){this.rawReuse++;this.rawMemory.delete(key);this.rawMemory.set(key,resident);return resident.slice(0);}
   let pending=this.rawInflight.get(key);
   if(pending)this.rawReuse++;
   if(!pending){
     pending=(async()=>{
       const cached=kind!=='legacy'&&this.disk?await this.disk.get(kind,id):null;
       if(cached){this.rawPersisted.add(key);return cached;}
       await this.networkSlot(kind,id);
       try{
         const contents=await this.readBody(await this.networkResponse(kind,id));
         if(performance.now()>=this.networkBackoffUntil&&++this.networkSuccesses>=24&&this.concurrency<this.maxConcurrency){
           this.concurrency++;this.networkSuccesses=0;
         }
         return contents;
       }catch(error){
         if(error.busy&&performance.now()>=this.networkBackoffUntil){
           this.concurrency=Math.max(1,Math.floor(this.concurrency*.7));
           this.networkBackoffUntil=performance.now()+3000;this.networkSuccesses=0;
         }
         throw error;
       }
       finally{this.releaseNetwork(kind);}
     })();
     this.rawInflight.set(key,pending);
   }
   try{
     const raw=await pending;
     if(image&&!this.closed&&!this.rawMemory.has(key)&&raw.byteLength<=48*1024*1024){
       this.rawMemory.set(key,raw);this.rawBytes+=raw.byteLength;
       while(this.rawBytes>48*1024*1024){const old=this.rawMemory.keys().next().value;this.rawBytes-=this.rawMemory.get(old).byteLength;this.rawMemory.delete(old);}
     }
     return raw.slice(0);
   }finally{if(this.rawInflight.get(key)===pending)this.rawInflight.delete(key);}
 }
 persistRaw(kind,id,buffer){
   const key=['texture','sculpt','data'].includes(kind)?'image'+id:kind+id;
   if(this.disk&&buffer&&!this.rawPersisted.has(key)){this.rawPersisted.add(key);this.disk.put(kind,id,buffer);}
 }
 async showDecoded(kind,id,result){
   if(this.closed)return;
   if(kind==='sculpt')this.storeResident(kind,id,{width:result.width,height:result.height,pixels:result.pixels},result.pixels.byteLength);
   else{
     const evicted=await this.onTexture(kind==='data'?'data:'+id:id,result,result.alpha,this.desired.get(kind+id)?.priority??100);
     if(!this.closed){for(const old of evicted??[]){if(old.startsWith('data:'))this.dataTextures.delete(old.slice(5));else this.textures.delete(old);}this.map(kind).set(id,true);}
   }
 }
 setUpgradeCandidates(items){this.upgradeCandidates=items;this.schedule();}
 async tryUpgrade(){
   if(!this.rawTextures||this.upgrading||this.closed||this.pending.size||this.localDeferred.size)return;
   const item=this.upgradeCandidates.find(a=>!this.upgradeAttempts.has(a.kind+a.id+':'+a.edge)&&this.map(a.kind).get(a.id)&&this.desired.has(a.kind+a.id));
   if(!item)return;
   const key=item.kind+item.id+':'+item.edge;this.upgradeAttempts.set(key,true);this.upgrading=true;
   try{
     const raw=await this.rawAsset(item.kind,item.id),saved=this.disk?raw.slice(0):null;
     const decoded=await this.decoder.decode(item.kind,raw,item.edge,item.priority);
     if(this.closed||!this.desired.has(item.kind+item.id))return;
     await this.showDecoded(item.kind,item.id,decoded);this.upgrades++;
     if(this.disk){if(saved)this.persistRaw(item.kind,item.id,saved);const packed=packDecoded(decoded);if(packed)this.disk.put('decoded-'+item.kind,item.id,packed);}
   }catch{/* Keep the already visible lower-quality image. */}
   finally{this.upgrading=false;if(!this.closed)this.schedule();}
 }
 async fetchMesh(id){
   let data=null;
   const stored=this.disk?await this.disk.get('decoded-mesh-v1',id):null;
   if(stored){try{data=this.meshDecoder?(await this.meshDecoder.decode(stored,{cached:true})).mesh:unpackMesh(stored);}catch{/* corrupt record: fall back to source asset */}if(data)this.decodedMeshHits++;}
   if(this.closed)return;
   if(!data){
     const raw=this.rawTextures?await this.rawAsset('mesh',id):await this.readBody(await this.networkResponse('mesh',id));
     if(this.disk)this.persistRaw('mesh',id,raw);
     const result=this.meshDecoder?await this.meshDecoder.decode(raw.slice(0),{persist:!!this.disk}):{mesh:await decodeMesh(new Uint8Array(raw))};
     data=result.mesh;
     const record=this.disk?(this.meshDecoder?result.record:packMesh(data)):null;
     if(record&&!this.closed)this.disk.put('decoded-mesh-v1',id,record);
   }
   if(!this.closed){const bytes=[data,...data.alternatives].reduce((total,level)=>total+level.faces.reduce((sum,f)=>sum+(f?f.positions.byteLength+(f.normals?.byteLength??0)+f.uv.byteLength+f.indices.byteLength:0),0),0);this.storeResident('mesh',id,data,bytes);}
 }
 async fetch(kind,id){
   if(kind==='mesh')return this.fetchMesh(id);
   const cachedKind=kind==='mesh'||kind==='texture'||kind==='sculpt'||kind==='data'||kind==='pbr';
   if(this.rawTextures&&['texture','sculpt','data'].includes(kind)){
     const stored=this.disk?unpackDecoded(await this.disk.get('decoded-'+kind,id)):null;
     if(stored){this.decodedHits++;await this.showDecoded(kind,id,stored);return;}
     const raw=await this.rawAsset(kind,id),saved=this.disk?raw.slice(0):null;
     const edge=kind==='sculpt'?128:desiredEdge(this.desired.get(kind+id)?.priority??100);
     const result=await this.decoder.decode(kind,raw,edge,this.desired.get(kind+id)?.priority??100);
     if(this.closed)return;
     // Persist the decoded record before transferring a sculpt buffer to the scene.
     const packed=this.disk?packDecoded(result):null;
     if(saved)this.persistRaw(kind,id,saved);
     if(packed)this.disk.put('decoded-'+kind,id,packed);
     await this.showDecoded(kind,id,result);return;
   }
   let cached=!this.rawTextures&&this.disk&&cachedKind?await this.disk.get(kind,id):null,response;
   if(cached)response=new Response(cached,{status:200});
   else if(this.rawTextures)response=new Response(await this.rawAsset(kind,id),{status:200});
   else response=await this.networkResponse(kind,id);
   if(kind==='legacy'||kind==='pbr'){
     const raw=await this.readBody(response),bytes=new Uint8Array(raw),start=performance.now();
     let data;
     try{data=kind==='legacy'?await decodeLegacyMaterial(bytes,id):decodePbrMaterial(bytes);}
     catch(error){const msg=String(error.message??'');error.materialReason=error instanceof SyntaxError?'JSON syntax':/^(Invalid |Unsupported |Trailing |Truncated |Excess |Material |Compressed )/.test(msg)&&msg.length<80?msg:'material decode';throw error;}
     finally{this.materialDecodeMs+=performance.now()-start;this.materialDecodeCount++;}
     if(kind==='pbr'&&this.disk&&!cached&&!this.closed)this.persistRaw(kind,id,raw);
     if(!this.closed)this.storeResident(kind,id,data,Math.max(1024,bytes.byteLength*4));
   }else if(kind==='sculpt'){
     const bitmap=await createImageBitmap(await response.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
     try{if(!this.closed){const ratio=Math.min(1,128/Math.max(bitmap.width,bitmap.height)),w=Math.max(2,Math.round(bitmap.width*ratio)),h=Math.max(2,Math.round(bitmap.height*ratio)),canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingEnabled=false;ctx.drawImage(bitmap,0,0,w,h);this.storeResident(kind,id,{width:w,height:h,pixels:ctx.getImageData(0,0,w,h).data},w*h*4);}}finally{bitmap.close();}
   }else{
     const bitmap=await createImageBitmap(await response.blob(),kind==='data'?{colorSpaceConversion:'none',premultiplyAlpha:'none'}:undefined);
     try{if(!this.closed){const gpuId=kind==='data'?'data:'+id:id;const evicted=await this.onTexture(gpuId,bitmap,response.headers.get("X-Texture-Alpha")!=="opaque",this.desired.get(kind+id)?.priority??100);if(!this.closed){for(const old of evicted??[]){if(old.startsWith('data:'))this.dataTextures.delete(old.slice(5));else this.textures.delete(old);}this.map(kind).set(id,true);}}}finally{bitmap.close();}
   }
 }
 stop(){this.closed=true;for(const waiter of this.networkWait)waiter.reject(Error('Asset loader closed'));this.networkWait=[];this.rawMemory.clear();this.rawBytes=0;this.rawInflight.clear();this.rawPersisted.clear();this.upgradeCandidates=[];this.decoder?.stop();this.meshDecoder?.stop();this.disk?.stop();clearTimeout(this.pauseTimer);this.abort.abort();this.queue.clear();this.pending.clear();this.inflight.clear();for(const timer of this.retrying.values())clearTimeout(timer);this.retrying.clear();this.desired.clear();this.requestedSince.clear();this.resident.clear();this.localDeferred.clear();this.deferredRequirements.clear();this.negative.clear();this.lastDemand.clear();this.retried.clear();this.sculpts.clear();this.meshes.clear();this.textures.clear();this.dataTextures.clear();this.legacy.clear();this.pbr.clear();}
}









