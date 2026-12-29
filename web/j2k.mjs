// Header validation before sending untrusted JPEG2000 to the client decoder.
// Reject oversize, signed, unusual subsampling and excess tiles/components.
export const MAX_IMAGE_BYTES=16*1024*1024,MAX_IMAGE_PIXELS=16*1024*1024;
export function codestream(input){
 const b=input instanceof Uint8Array?input:new Uint8Array(input),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length<4||b.length>MAX_IMAGE_BYTES)throw Error('Image size limit');
 if(b[0]===255&&b[1]===79)return b;
 if(b.length<12||v.getUint32(0)!==12||v.getUint32(4)!==0x6a502020||v.getUint32(8)!==0x0d0a870a)throw Error('Not JPEG2000');
 for(let p=0;p+8<=b.length;){
  let n=v.getUint32(p),type=v.getUint32(p+4),h=8;
  if(n===1){if(p+16>b.length||v.getUint32(p+8)!==0)throw Error('JP2 box limit');n=v.getUint32(p+12);h=16;}
  if(n===0)n=b.length-p;
  if(n<h||p+n>b.length)throw Error('Invalid JP2 box');
  if(type===0x6a703263)return b.subarray(p+h,p+n);p+=n;
 }
 throw Error('Missing JP2 codestream');
}
export function j2kHeader(input){
 const b=codestream(input),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length<45||v.getUint16(0)!==0xff4f||v.getUint16(2)!==0xff51)throw Error('Missing J2K SIZ');
 const n=v.getUint16(4),xs=v.getUint32(8),ys=v.getUint32(12),xo=v.getUint32(16),yo=v.getUint32(20),
   xt=v.getUint32(24),yt=v.getUint32(28),xto=v.getUint32(32),yto=v.getUint32(36),c=v.getUint16(40),w=xs-xo,h=ys-yo;
 if(n!==38+3*c||b.length<4+n||w<1||h<1||w*h>MAX_IMAGE_PIXELS||Math.max(w,h)>8192||c<1||c>4||!xt||!yt||xto>xo||yto>yo||Math.ceil((xs-xto)/xt)*Math.ceil((ys-yto)/yt)>256||xt*yt>MAX_IMAGE_PIXELS)throw Error('Unsupported or oversized J2K image');
 for(let i=0;i<c;i++)if(b[42+i*3]!==7||b[43+i*3]!==1||b[44+i*3]!==1)throw Error('Unsupported J2K component');
 return {width:w,height:h,components:c,bytes:b,offset:[xo,yo]};
}
export function decodeJ2K(input,JpxImage,maxSize=1024,sculpt=false){
 const h=j2kHeader(input),j=new JpxImage();j.failOnCorruptedImage=true;j.parse(h.bytes);
 if(j.width!==h.width||j.height!==h.height||j.componentsCount!==h.components)throw Error('J2K header mismatch');
 const ratio=Math.min(1,maxSize/Math.max(h.width,h.height)),w=Math.max(1,Math.round(h.width*ratio)),height=Math.max(1,Math.round(h.height*ratio)),pixels=new Uint8ClampedArray(w*height*4);
 // Map nearest samples from each decoded tile. Independent numerical channels,
 // including RGB under zero alpha, are preserved. No server conversion.
 let covered=0,alpha=false;
 for(const t of j.tiles){
  const x0=t.left-h.offset[0],y0=t.top-h.offset[1];
  if(x0<0||y0<0||x0+t.width>h.width||y0+t.height>h.height||t.items.length!==t.width*t.height*h.components)throw Error('Invalid J2K tile');
  if(!sculpt&&!alpha&&(h.components===2||h.components===4)){for(let i=h.components-1;i<t.items.length;i+=h.components){if(t.items[i]!==255){alpha=true;break;}}}
  for(let y=Math.max(0,Math.ceil(y0*height/h.height));y<Math.min(height,Math.ceil((y0+t.height)*height/h.height));y++){
   const sy=Math.floor(y*h.height/height)-y0;
   for(let x=Math.max(0,Math.ceil(x0*w/h.width));x<Math.min(w,Math.ceil((x0+t.width)*w/h.width));x++){
    const sx=Math.floor(x*h.width/w)-x0,i=(sy*t.width+sx)*h.components,k=(y*w+x)*4;
    const r=t.items[i],a=sculpt?255:h.components===4?t.items[i+3]:h.components===2?t.items[i+1]:255;
    pixels[k]=r;pixels[k+1]=h.components>=3?t.items[i+1]:r;pixels[k+2]=h.components>=3?t.items[i+2]:r;pixels[k+3]=a;alpha||=a!==255;covered++;
   }
  }
 }
 if(covered!==w*height)throw Error('Incomplete J2K image');
 return {width:w,height,pixels,alpha,sourceWidth:h.width,sourceHeight:h.height};
}

