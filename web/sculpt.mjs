// Decode the simulator-provided RGB sculpt map into normalized local vertices.
// Stitch seams according to sculpt type; no fabricated geometry/texture.
export function sculptMesh(image,type,detail=16){
 const {width:w,height:h,pixels}=image;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<2||h<2||w>128||h>128||pixels.length!==w*h*4)throw Error('Invalid sculpt map');
 const stitch=type&7,mirror=!!(type&128),invert=!!(type&64);
 if(stitch<1||stitch>4)throw Error('Unsupported sculpt stitching');
 const n=Math.min(32,Math.max(4,Math.min(w,h,detail))),positions=new Float32Array((n+1)*(n+1)*3),uv=new Float32Array((n+1)*(n+1)*2),indices=new Uint16Array(n*n*6);
 let k=0;
 for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){
   const u=x/n,v=y/n,sx=(mirror!==invert?1-u:u);
   let ix=Math.floor(sx*w),iy=Math.floor(v*h);
   if(stitch===1&&(y===0||y===n))ix=Math.floor(w/2);
   if(ix===w)ix=[1,2,4].includes(stitch)?0:w-1;
   if(iy===h)iy=stitch===2?0:h-1;
   const p=(iy*w+ix)*4,j=(y*(n+1)+x);
   positions[j*3]=(pixels[p]/255-.5)*(mirror?-1:1);positions[j*3+1]=pixels[p+1]/255-.5;positions[j*3+2]=pixels[p+2]/255-.5;
   uv[j*2]=u;uv[j*2+1]=v;
   if(x<n&&y<n){const a=j,b=j+1,c=j+n+1,d=c+1;indices.set([a,c,b,b,c,d],k);k+=6;}
 }
 return {faces:[{positions,uv,indices}],triangles:indices.length/3,sculpt:true};
}
