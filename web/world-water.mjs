// Region water levels are simulator metadata; the ocean outside known regions
// is a visual extension of the root water, never another simulator's terrain.
const finite=Number.isFinite;
const size=v=>Number.isInteger(v)&&v>=256&&v<=2048&&v%256===0;
const height=v=>finite(v)&&Math.abs(v)<=65536;
const intersects=(a,b)=>a.x0<b.x1&&a.x1>b.x0&&a.z0<b.z1&&a.z1>b.z0;
function regionRect(width,h,offset,rootW,rootH,y){
  const x0=offset[0]-(rootW-1)/2,z1=(rootH-1)/2-offset[1];
  return {x0,x1:x0+width,z0:z1-h,z1,y,horizon:false};
}
function subtract(a,b){
  if(!intersects(a,b))return [a];
  const x0=Math.max(a.x0,b.x0),x1=Math.min(a.x1,b.x1),z0=Math.max(a.z0,b.z0),z1=Math.min(a.z1,b.z1);
  return [
    {...a,x1:x0},{...a,x0:x1},
    {...a,x0,x1,z1:z0},{...a,x0,x1,z0:z1}
  ].filter(r=>r.x1>r.x0&&r.z1>r.z0);
}
export function waterRegions(rootW,rootH,rootLevel,neighbors=[]){
  if(!size(rootW)||!size(rootH))return [];
  const root=regionRect(rootW,rootH,[0,0],rootW,rootH,rootLevel);
  const known=[root];
  for(const n of neighbors){
    if(!size(n.width)||!size(n.height)||!height(n.water)||!Array.isArray(n.offset)||n.offset.length!==2||
       !n.offset.every(v=>Number.isSafeInteger(v)&&v%256===0&&Math.abs(v)<=0xffffffff))continue;
    const r=regionRect(n.width,n.height,n.offset,rootW,rootH,n.water);
    // Bad or duplicated overlapping announcements must not create layered water.
    if(!known.some(k=>intersects(k,r)))known.push(r);
  }
  let ocean=[];
  if(height(rootLevel)){
    const extent=Math.max(8192,rootW*4,rootH*4);
    ocean=[{x0:-extent,x1:extent,z0:-extent,z1:extent,y:rootLevel,horizon:true}];
    for(const r of known)ocean=ocean.flatMap(a=>subtract(a,r));
  }
  return [...ocean,...known.filter(r=>height(r.y))];
}
export function waterVertices(rootW,rootH,rootLevel,neighbors=[]){
  const rectangles=waterRegions(rootW,rootH,rootLevel,neighbors);
  const out=new Float32Array(rectangles.length*36);let i=0;
  for(const r of rectangles){
    const p=[[r.x0,r.y,r.z0],[r.x1,r.y,r.z0],[r.x1,r.y,r.z1],[r.x0,r.y,r.z1]];
    for(const n of [0,1,2,0,2,3]){out.set([...p[n],Number(r.horizon),0,0],i);i+=6;}
  }
  return out;
}
