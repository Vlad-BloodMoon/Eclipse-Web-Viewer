import {sceneData} from './terrain.mjs';

export function neighborDistance(region,view){
  const eye=view?.eye??[0,0,0],anchor=view?.anchor??eye;
  const [x,y]=region.offset;
  const dist=p=>Math.hypot(Math.max(x-p[0],0,p[0]-x-region.width),Math.max(y-p[1],0,p[1]-y-region.height));
  return Math.min(dist(eye),dist(anchor));
}
export function terrainStep(distance){return distance<96?1:distance<256?2:distance<512?4:distance<896?8:16;}
export function terrainTranslation(region,rootWidth,rootHeight){
  return [region.offset[0]+(region.width-rootWidth)/2,-(region.offset[1]+(region.height-rootHeight)/2)||0];
}
function validRegion(e){
  return /^[a-f0-9]{16}$/.test(e.regionKey)&&Number.isSafeInteger(e.generation)&&
   [e.width,e.height].every(v=>Number.isInteger(v)&&v>=256&&v<=2048&&v%256===0)&&
   Array.isArray(e.offset)&&e.offset.length===2&&e.offset.every(v=>Number.isSafeInteger(v)&&v%256===0&&Math.abs(v)<=0xffffffff);
}
export class NeighborTerrain {
 constructor(createCore){this.createCore=createCore;this.regions=new Map();}
 async packets(events){
   for(const e of events){
     if(e.type==='neighbor-region'){
       if(!validRegion(e))continue;
       if(this.regions.get(e.regionKey)?.generation===e.generation)continue;
       const core=await this.createCore();
       if(!core.live_terrain_begin(e.width,e.height))continue;
       this.regions.set(e.regionKey,{...e,core,dirty:true,step:null});
     }else if(e.type==='neighbor-remove'){
       if(this.regions.get(e.regionKey)?.generation===e.generation)this.regions.delete(e.regionKey);
     }else if(e.type==='neighbor-terrain'){
       const r=this.regions.get(e.regionKey);if(!r||r.generation!==e.generation)continue;
       const bytes=Uint8Array.from(atob(e.data),c=>c.charCodeAt(0));
       const p=r.core.terrain_prepare_input(bytes.byteLength);
       if(!p)continue;
       new Uint8Array(r.core.memory.buffer,p,bytes.byteLength).set(bytes);
       if(r.core.live_terrain_push(e.layer))r.dirty=true;
     }
   }
 }
 build(rootWidth,rootHeight,view){
   const candidates=[...this.regions.values()].map(r=>({r,distance:neighborDistance(r,view)})).sort((a,b)=>a.distance-b.distance),tiles=[];
   // Pace uploads rather than cap visible regions. Remaining dirty regions
   // are visited during subsequent worker builds.
   for(const {r,distance} of candidates){
     const step=terrainStep(distance);
     if(!r.dirty&&r.step===step)continue;
     r.dirty=false;r.step=step;
     if(!r.core.live_terrain_rebuild_lod(step))continue;
     const data=sceneData(r.core),vertices=data.vertices.slice(),[dx,dz]=terrainTranslation(r,rootWidth,rootHeight);
     for(let i=0;i<vertices.length;i+=6){vertices[i]+=dx;vertices[i+2]+=dz;}
     tiles.push({regionKey:r.regionKey,generation:r.generation,vertices,count:data.count,center:[dx,dz],
                 received:r.core.live_terrain_received(),step});
     if(tiles.length>=3)break;
   }
   return tiles;
 }
}
