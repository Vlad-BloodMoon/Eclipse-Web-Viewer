// Browser adapter for the Aurora/LLVolume WebAssembly generator (see NOTICE.md).
const SHAPE_BYTES=23, MAX_WORDS=2000000, MAX_CACHE=48*1024*1024;
const defaultForm={path:16,profile:1,begin:0,end:0,args:[100,100,0,0,0,0,0,0,0,0,0],profileBegin:0,profileEnd:0,hollow:0};
export function packShape(form=defaultForm){
 if(form.args?.length!==11)throw Error('Invalid prim fields');
 const b=new Uint8Array(SHAPE_BYTES),v=new DataView(b.buffer);
 b[0]=form.path;b[1]=form.profile;v.setUint16(2,form.begin,true);v.setUint16(4,form.end,true);b.set(form.args,6);
 v.setUint16(17,form.profileBegin,true);v.setUint16(19,form.profileEnd,true);v.setUint16(21,form.hollow,true);return b;
}
export class PrimCore{
 constructor(core){if(!core?.memory||!core.prim_prepare_input||!core.prim_generate||!core.prim_output_ptr)throw Error('Volume WASM exports missing');this.core=core;this.cache=new Map();this.bytes=0;}
 decode(form,detail,type=256,image=null){
   const shape=packShape(form),w=image?.width??0,h=image?.height??0;
   if(image&&(!Number.isInteger(w)||!Number.isInteger(h)||w<2||h<2||w>128||h>128||image.pixels?.length!==w*h*4))return null;
   const core=this.core,ptr=core.prim_prepare_input(SHAPE_BYTES+(image?.pixels.length??0));if(!ptr)return null;
   const input=new Uint8Array(core.memory.buffer,ptr,SHAPE_BYTES+(image?.pixels.length??0));input.set(shape);if(image)input.set(image.pixels,SHAPE_BYTES);
   const length=core.prim_generate(detail,type,w,h);if(!length)return null;
   if(length>MAX_WORDS)throw Error('Volume output exceeds bounds');
   const data=new Float32Array(core.memory.buffer,core.prim_output_ptr(),length);
   const count=data[0];if(!Number.isInteger(count)||count<1||count>45)throw Error('Invalid volume face count');
   const faces=[];let i=1,triangles=0,bytes=0;
   for(let f=0;f<count;f++){
     const faceId=data[i++],n=data[i++],m=data[i++];
     if(!Number.isInteger(n)||n<0||n>65535||!Number.isInteger(m)||m<0||m%3||i+8*n+m>length)throw Error('Truncated volume face');
     const positions=data.slice(i,i+3*n);i+=3*n;
     const normals=data.slice(i,i+3*n);i+=3*n;
     const uv=data.slice(i,i+2*n);i+=2*n;
     const indices=Uint16Array.from(data.subarray(i,i+m));i+=m;
     faces.push({faceId,positions,normals,uv,indices});triangles+=m/3;bytes+=positions.byteLength+normals.byteLength+uv.byteLength+indices.byteLength;
   }
   if(i!==length)throw Error('Invalid volume length');if(!triangles)return null;
   return {faces,triangles,bytes,primitive:type===256,sculpt:type!==256};
 }
 cached(key,create){
   if(this.cache.has(key)){const hit=this.cache.get(key);this.cache.delete(key);this.cache.set(key,hit);return hit;}
   const mesh=create(),cost=mesh?.bytes??64;
   while(this.cache.size&&(this.bytes+cost>MAX_CACHE||this.cache.size>=2048)){const k=this.cache.keys().next().value;this.bytes-=this.cache.get(k)?.bytes??64;this.cache.delete(k);}
   if(cost<=MAX_CACHE){this.cache.set(key,mesh);this.bytes+=cost;}return mesh;
 }
 volume(form,level){if(!form)return null;return this.cached('p:'+level+':'+packShape(form).join(','),()=>this.decode(form,level));}
 sculpt(id,image,type,level){return this.cached('s:'+id+':'+type+':'+level,()=>this.decode(defaultForm,level,type,image));}
}
export async function loadPrimCore(){
 const response=await fetch(new URL('./eclipse_core.wasm',import.meta.url));if(!response.ok)throw Error('Cannot load LLVolume WASM: '+response.status);
 const {instance}=await WebAssembly.instantiate(await response.arrayBuffer());return new PrimCore(instance.exports);
}
