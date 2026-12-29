// The OpenJPEG wrapper does not preserve independent alpha reliably in v1.2.2.
// Restrict this fast path to gray/RGB, regular single-tile zero-offset images.
// All other inputs use the established JS decoder (including sculpt maps).
import {j2kHeader,decodeJ2K} from './j2k.mjs';
export function fastHeader(input){
 const h=j2kHeader(input),b=h.bytes,v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(![1,3].includes(h.components)||h.offset.some(Boolean)||v.getUint32(32)||v.getUint32(36)||v.getUint32(24)<h.width||v.getUint32(28)<h.height)return null;
 let levels=null;
 // Check coding style in the main header. Reject component-specific options
 // (COC), unusual progression, or truncated segments rather than guessing.
 for(let p=2;p+4<=b.length;){
  const marker=v.getUint16(p);if(marker===0xff90)break;
  if(marker===0xff53)return null;
  const n=v.getUint16(p+2);if(n<2||p+2+n>b.length)return null;
  if(marker===0xff52){if(n<12)return null;levels=b[p+9];if(levels>12)return null;}
  p+=2+n;
 }
 return levels===null?null:{...h,levels};
}
export function decodeFast(input,codec,cap=1024,sculpt=false){
 const h=fastHeader(input);if(!h||sculpt)return null;
 const edge=Math.max(h.width,h.height),reduce=Math.min(h.levels,Math.max(0,Math.ceil(Math.log2(edge/cap))));
 const factor=2**reduce,w=Math.ceil(h.width/factor),height=Math.ceil(h.height/factor);
 const d=new codec.J2KDecoder();
 try{
  d.getEncodedBuffer(h.bytes.length).set(h.bytes);
  d.decodeSubResolution(reduce,0);
  const info=d.getFrameInfo(),data=d.getDecodedBuffer();
  if(info.width!==h.width||info.height!==h.height||info.bitsPerSample!==8||info.isSigned||info.componentCount!==h.components||data.length!==w*height*h.components)throw Error('OpenJPEG output layout mismatch');
  const ratio=Math.min(1,cap/Math.max(w,height)),tw=Math.max(1,Math.floor(w*ratio)),th=Math.max(1,Math.floor(height*ratio)),pixels=new Uint8ClampedArray(tw*th*4);
  for(let y=0;y<th;y++)for(let x=0;x<tw;x++){
   const from=(Math.floor(y*height/th)*w+Math.floor(x*w/tw))*h.components,to=(y*tw+x)*4;
   pixels[to]=data[from];pixels[to+1]=h.components===3?data[from+1]:data[from];pixels[to+2]=h.components===3?data[from+2]:data[from];pixels[to+3]=255;
  }
  return {width:tw,height:th,pixels,alpha:false,sourceWidth:h.width,sourceHeight:h.height,codec:'openjpeg',reduce};
 }finally{d.delete();}
}
let loading;
async function wasmCodec(){
 if(!loading)loading=(async()=>{
  const [{default:factory},response]=await Promise.all([import('./openjpeg-codec.mjs'),fetch(new URL('./openjpegwasm_decode.wasm',import.meta.url))]);
  if(!response.ok)throw Error('OpenJPEG WASM unavailable');
  return factory({wasmBinary:await response.arrayBuffer(),print:()=>{},printErr:()=>{}});
 })().catch(()=>null);
 return loading;
}
export async function decodeImage(input,JpxImage,cap,sculpt){
 if(!sculpt&&fastHeader(input)){
  const codec=await wasmCodec();if(codec)try{const result=decodeFast(input,codec,cap,false);if(result)return result;}catch{/* Preserve the established decoder on unsupported images. */}
 }
 return {...decodeJ2K(input,JpxImage,cap,sculpt),codec:'javascript',reduce:0};
}
