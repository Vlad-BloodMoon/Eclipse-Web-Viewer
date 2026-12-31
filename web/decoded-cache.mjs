// Portable, bounded RGBA records for the browser's local IndexedDB only.
const HEADER=24,MAGIC=0x45435831;
export function packDecoded(image){
 const {width:w,height:h,pixels,alpha}=image,sw=image.sourceWidth??w,sh=image.sourceHeight??h;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>1024*1024||pixels.byteLength!==w*h*4)return null;
 const out=new ArrayBuffer(HEADER+pixels.byteLength),v=new DataView(out);
 [MAGIC,w,h,sw,sh,alpha?1:0].forEach((n,i)=>v.setUint32(i*4,n));
 new Uint8Array(out,HEADER).set(pixels);return out;
}
export function unpackDecoded(buffer){
 if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<HEADER)return null;
 const v=new DataView(buffer);
 const [magic,w,h,sw,sh,a]=Array.from({length:6},(_,i)=>v.getUint32(i*4));
 if(magic!==MAGIC||!w||!h||w*h>1024*1024||sw<w||sh<h||sw>8192||sh>8192||a>1||buffer.byteLength!==HEADER+w*h*4)return null;
 return {width:w,height:h,sourceWidth:sw,sourceHeight:sh,alpha:!!a,pixels:new Uint8ClampedArray(buffer,HEADER)};
}
export const desiredEdge=priority=>priority<8?1024:priority<25?512:priority<70?256:128;


// Do not read/decode/download for an "upgrade" that cannot change the image.
export function textureUpgradeEdge(priority,plan,currentEdge){
 if(!plan)return null;
 const edge=Math.min(desiredEdge(priority),Math.max(plan.w,plan.h));
 return edge>currentEdge?edge:null;
}
