// Browser-local CPU decoding; never converts images on the relay.
import {JpxImage} from './j2k-codec.mjs';
import {decodeImage} from './openjpeg.mjs';
import {MAX_IMAGE_BYTES,MAX_IMAGE_PIXELS} from './j2k.mjs';
self.onmessage=async({data:{id,kind,buffer,edge=1024}})=>{
 try{
  const bytes=new Uint8Array(buffer);
  if(!bytes.length||bytes.length>MAX_IMAGE_BYTES)throw Error('Image size limit');
  let result;const cap=kind==='sculpt'?128:Math.max(32,Math.min(1024,edge));
  if((bytes[0]===255&&bytes[1]===79)||(bytes[4]===0x6a&&bytes[5]===0x50)){
   result=await decodeImage(bytes,JpxImage,cap,kind==='sculpt');
  }else{
   // Native PNG/JPEG fallback; server never converts. Browser image decoder
   // receives only bounded network input; reject oversize decoded dimensions.
   const bitmap=await createImageBitmap(new Blob([bytes]),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
   try{
    if(bitmap.width*bitmap.height>MAX_IMAGE_PIXELS)throw Error('Image pixel limit');
    const scale=Math.min(1,cap/Math.max(bitmap.width,bitmap.height)),width=Math.max(1,Math.round(bitmap.width*scale)),height=Math.max(1,Math.round(bitmap.height*scale)),canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.imageSmoothingEnabled=kind!=='sculpt';ctx.drawImage(bitmap,0,0,width,height);
    const pixels=ctx.getImageData(0,0,width,height).data;let alpha=false;
    for(let i=3;i<pixels.length;i+=4){if(kind==='sculpt')pixels[i]=255;else alpha||=pixels[i]!==255;}
    if(kind!=='sculpt'&&scale<1&&bytes[0]===137&&bytes[1]===80)alpha=true;
    result={width,height,pixels,alpha,sourceWidth:bitmap.width,sourceHeight:bitmap.height,codec:'native'};
   }finally{bitmap.close();}
  }
  self.postMessage({id,...result},[result.pixels.buffer]);
 }catch(e){self.postMessage({id,error:String(e.message??e)});}
};

