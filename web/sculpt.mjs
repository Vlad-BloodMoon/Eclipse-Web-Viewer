// Independent sculpt-map sampler. Resolution, seam and mirror behavior
// checked against Firestorm llvolume.cpp sculpt mesh generation.
export function sculptMesh(image,type,detail=16){
 const {width:w,height:h,pixels}=image;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<2||h<2||w>128||h>128||pixels.length!==w*h*4)throw Error('Invalid sculpt map');
 const stitch=type&7,mirror=!!(type&128),invert=!!(type&64);
 if(stitch<1||stitch>4)throw Error('Unsupported sculpt stitching');
 // Respect map aspect and vertex budget rather than force a square grid.
 const budget=Math.max(16,Math.min(32*32,detail*detail,Math.floor(w*h/4)));
 const rows=Math.max(4,Math.min(Math.floor(budget/4),Math.floor(Math.sqrt(budget*h/w))));
 const cols=Math.max(4,Math.floor(budget/rows));
 const positions=new Float32Array(rows*cols*3),uv=new Float32Array(rows*cols*2),indices=new Uint16Array((rows-1)*(cols-1)*6);
 let k=0;
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
   const u=x/(cols-1),v=y/(rows-1),sx=(mirror!==invert?1-u:u);
   let ix=Math.floor(sx*w),iy=Math.floor(v*h);
   if(stitch===1&&(y===0||y===rows-1))ix=Math.floor(w/2);
   if(ix===w)ix=[1,2,4].includes(stitch)?0:w-1;
   if(iy===h)iy=stitch===2?0:h-1;
   const p=(iy*w+ix)*4,j=(y*cols+x);
   positions[j*3]=(pixels[p]/255-.5)*(mirror?-1:1);positions[j*3+1]=pixels[p+1]/255-.5;positions[j*3+2]=pixels[p+2]/255-.5;
   // Reverse texture coordinates together with horizontal map sampling.
   uv[j*2]=sx;uv[j*2+1]=v;
   if(x<cols-1&&y<rows-1){const a=j,b=j+1,c=j+cols,d=c+1;indices.set([a,c,b,b,c,d],k);k+=6;}
 }
 return {faces:[{positions,uv,indices}],triangles:indices.length/3,sculpt:true,rows,cols};
}
