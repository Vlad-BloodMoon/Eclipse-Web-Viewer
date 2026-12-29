// Memory planning includes the complete mip chain. Reserve a low-resolution
// allocation for every possible resident texture before spending on detail.
export const TEXTURE_BUDGET=256*1024*1024;
export const TEXTURE_CAPACITY=1536;
export const FALLBACK_EDGE=128;
export function mipBytes(w,h){
 let bytes=0;
 for(;;){bytes+=w*h*4;if(w===1&&h===1)return bytes;w=Math.max(1,w>>1);h=Math.max(1,h>>1);}
}
export function texturePlan(w,h,{used=0,count=0,priority=0,budget=TEXTURE_BUDGET,capacity=TEXTURE_CAPACITY,reserveEdge=FALLBACK_EDGE}={}){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||count>=capacity)return null;
 const spare=budget-used-Math.max(0,capacity-count-1)*mipBytes(reserveEdge,reserveEdge);
 const cap=priority<8?1024:priority<25?512:priority<70?256:128;
 let edge=Math.min(Math.max(w,h),cap),tw,th,bytes;
 for(;;){
   const ratio=edge/Math.max(w,h);tw=Math.max(1,Math.floor(w*ratio));th=Math.max(1,Math.floor(h*ratio));bytes=mipBytes(tw,th);
   if(bytes<=spare)return {w:tw,h:th,bytes,levels:1+Math.floor(Math.log2(Math.max(tw,th))),reduced:tw<w||th<h};
   if(edge<=1)return null;edge=Math.max(1,Math.floor(edge/2));
 }
}

