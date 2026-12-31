// Versioned, device-local decoded mesh record. No identity or authentication
// data. Bounds mirror the original binary LLSD decoder. Each output typed
// array owns its buffer, so it remains safe to transfer to the scene worker.
const MAGIC=0x314d4345,MAX=16*1024*1024,LODS=['high_lod','medium_lod','low_lod','lowest_lod'];
const align=n=>(n+3)&~3;
export function packMesh(mesh){
 const levels=[mesh,...mesh.alternatives??[]];
 if(!levels.length||levels.length>4)return null;
 let size=12;
 for(const level of levels){
  if(!LODS.includes(level.lod)||level.faces.length>255)return null;
  size+=8;
  for(const f of level.faces){size+=12;if(f)size+=align(f.positions.byteLength+(f.normals?.byteLength??0)+f.uv.byteLength+f.indices.byteLength);}
 }
 if(size>MAX)return null;
 const out=new ArrayBuffer(size),v=new DataView(out),bytes=new Uint8Array(out);let at=0;
 const word=n=>{v.setUint32(at,n,true);at+=4;};
 const copy=a=>{bytes.set(new Uint8Array(a.buffer,a.byteOffset,a.byteLength),at);at+=a.byteLength;};
 word(MAGIC);word(levels.length);word(mesh.rigged?1:0);
 for(const level of levels){
  word(LODS.indexOf(level.lod));word(level.faces.length);
  for(const f of level.faces){
   if(!f){word(0xffffffff);word(0);word(0);continue;}
   word(f.positions.length/3);word(f.indices.length);word(f.normals?1:0);
   copy(f.positions);if(f.normals)copy(f.normals);copy(f.uv);copy(f.indices);at=align(at);
  }
 }
 return out;
}
export function unpackMesh(buffer){
 try{
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<12||buffer.byteLength>MAX)return null;
  const v=new DataView(buffer);let at=0;
  const word=()=>{const n=v.getUint32(at,true);at+=4;return n;};
  const get=(Type,n)=>{const end=at+n*Type.BYTES_PER_ELEMENT;if(end>buffer.byteLength)throw Error('Truncated mesh cache');const a=new Type(buffer.slice(at,end));at=end;return a;};
  if(word()!==MAGIC)return null;const count=word(),rigged=word();if(count<1||count>4||rigged>1)return null;
  const levels=[];let lastLod=-1;
  for(let i=0;i<count;i++){
   const lod=word(),faceCount=word();if(lod>3||lod<=lastLod||faceCount>255)throw Error('Invalid mesh cache level');lastLod=lod;
   const faces=[];let triangles=0;
   for(let j=0;j<faceCount;j++){
    const n=word(),m=word(),norm=word();
    if(n===0xffffffff){if(m||norm)throw Error('Invalid null face');faces.push(null);continue;}
    if(n>65536||m%3||norm>1||(triangles+=m/3)>180000)throw Error('Invalid mesh cache face');
    const positions=get(Float32Array,n*3),normals=norm?get(Float32Array,n*3):null,uv=get(Float32Array,n*2),indices=get(Uint16Array,m);at=align(at);
    if(!positions.every(Number.isFinite)||!uv.every(Number.isFinite)||normals&&!normals.every(Number.isFinite)||!indices.every(x=>x<n))throw Error('Invalid mesh cache vertex');
    faces.push({positions,normals,uv,indices});
   }
   if(!triangles)throw Error('Empty mesh cache level');levels.push({faces,lod:LODS[lod],triangles});
  }
  if(at!==buffer.byteLength)return null;
  return {...levels[0],alternatives:levels.slice(1),rigged:!!rigged};
 }catch{return null;}
}
