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
 const head=new LLSD(bytes),header=head.value();
 for(const lod of ['high_lod','medium_lod','low_lod','lowest_lod']){
  const info=header?.[lod];if(!info||!Number.isInteger(info.offset)||!Number.isInteger(info.size)||info.offset<0||info.size<=0)continue;
  const start=head.i+info.offset,end=start+info.size;if(end>bytes.length)continue;
  const raw=await inflate(bytes.subarray(start,end)),faces=new LLSD(raw).value();
  if(!Array.isArray(faces)||faces.length>255)throw Error('Invalid mesh face count');
  let triangles=0;
  const result=faces.map(face=>{
   if(face.NoGeometry)return null;
   const positions=unpack(face.Position,3,face.PositionDomain,[[-.5,-.5,-.5],[.5,.5,.5]]);
   const count=positions.length/3;if(count>65536)throw Error('Mesh vertex limit');
   const uv=face.TexCoord0?unpack(face.TexCoord0,2,face.TexCoord0Domain,[[0,0],[1,1]]):new Float32Array(count*2);
   if(uv.length!==count*2)throw Error('Invalid mesh UV count');
   const b=face.TriangleList;if(!(b instanceof Uint8Array)||b.length%6)throw Error('Invalid mesh triangle list');
   triangles+=b.length/6;if(triangles>180000)throw Error('Mesh triangle limit');
   const v=new DataView(b.buffer,b.byteOffset,b.byteLength),indices=new Uint16Array(b.length/2);
   for(let i=0;i<indices.length;i++){indices[i]=v.getUint16(i*2,true);if(indices[i]>=count)throw Error('Invalid mesh index');}
   return {positions,uv,indices};
  });
  return {faces:result,lod,triangles,rigged:!!header.skin?.size};
 }
 throw Error('Mesh contains no supported LOD');
}

export class AssetLoader {
 constructor(auth,onChange,onTexture){this.auth=auth;this.onChange=onChange;this.onTexture=onTexture;this.meshBytes=0;this.meshes=new Map();this.textures=new Map();this.queue=[];this.pending=new Set();this.active=0;this.closed=false;this.failures=0;this.ready=false;this.abort=new AbortController();}
 request(kind,id){
   if(!this.ready||this.closed||!/^[a-f0-9]{32}$/.test(id)||/^0+$/.test(id))return;
   const map=kind==='mesh'?this.meshes:this.textures,key=kind+id;
   if(map.has(id)||this.pending.has(key)||this.queue.length>=768||map.size+this.pending.size>=1024)return;
   this.pending.add(key);this.queue.push({kind,id,key});this.pump();
 }
 async pump(){
   while(!this.closed&&this.active<3&&this.queue.length){
     const {kind,id,key}=this.queue.shift();this.active++;
     this.fetch(kind,id).catch(()=>{if(!this.closed){(kind==='mesh'?this.meshes:this.textures).set(id,null);this.failures++;}}).finally(()=>{this.active--;this.pending.delete(key);if(!this.closed){this.onChange();setTimeout(()=>this.pump(),120);}});
   }
 }
 async fetch(kind,id){
   const response=await fetch('./api/asset/'+kind+'/'+id,{headers:this.auth,cache:'no-store',signal:this.abort.signal});
   if(!response.ok)throw Error('Asset fetch failed');
   if(kind==='mesh'){
     const data=await decodeMesh(new Uint8Array(await response.arrayBuffer()));if(!this.closed){const bytes=data.faces.reduce((sum,f)=>sum+(f?f.positions.byteLength+f.uv.byteLength+f.indices.byteLength:0),0);if(this.meshBytes+bytes>128*1024*1024)throw Error('Local mesh budget reached');this.meshBytes+=bytes;this.meshes.set(id,data);}
   }else{
     const bitmap=await createImageBitmap(await response.blob());
     try{if(!this.closed){this.onTexture(id,bitmap);this.textures.set(id,true);}}finally{bitmap.close();}
   }
 }
 stop(){this.closed=true;this.abort.abort();this.queue.length=0;this.meshes.clear();this.textures.clear();}
}
