import {ObjectStore,buildTexturedObjects,mapEntities,collectAssetDemand,FaceVertexCache} from './objects.mjs';

// Worker-owned scene state. Exact batch comparison means unchanged static
// buffers are not transferred or re-uploaded even when avatars move.
export class SceneEngine {
 constructor(){this.objects=new ObjectStore();this.neighbors=new Map();this.meshes=new Map();this.legacy=new Map();this.pbr=new Map();this.sculpts=new Map();this.sculptGeometry=new Map();this.previous=new Map();this.vertexCache=new FaceVertexCache();this.lodState=new Map();this.dirty=true;}
 packets(events){
   for(const e of events){
     if(e.type==='neighbor-region'){
       if(!/^[a-f0-9]{16}$/.test(e.regionKey)||!Array.isArray(e.offset)||e.offset.length!==2||!e.offset.every(v=>Number.isSafeInteger(v)&&v%256===0&&Math.abs(v)<=0xffffffff))continue;
       const old=this.neighbors.get(e.regionKey);
       if(!old||old.offset[0]!==e.offset[0]||old.offset[1]!==e.offset[1]){
         this.neighbors.set(e.regionKey,{offset:[...e.offset],store:new ObjectStore()});this.dirty=true;
       }
     }else if(e.type==='neighbor-remove'){
       if(this.neighbors.delete(e.regionKey))this.dirty=true;
     }else if(e.type==='neighbor-objects'){
       const region=this.neighbors.get(e.regionKey);
       if(region&&region.store.apply(e.messageId,Uint8Array.from(atob(e.data),c=>c.charCodeAt(0))))this.dirty=true;
     }else if(e.type==='objects'||e.type===undefined){
       if(this.objects.apply(e.messageId,Uint8Array.from(atob(e.data),c=>c.charCodeAt(0))))this.dirty=true;
     }
   }
 }
 combined(agent){
   if(!this.neighbors.size)return this.objects;
   const items=new Map(this.objects.items), avatars=new Set([...items.values()].filter(o=>o.pcode===47).map(o=>o.uuid));
   if(agent)avatars.add(agent);
   for(const [key,{offset,store}] of this.neighbors){
     for(const o of store.items.values()){
       if(o.pcode===47){if(avatars.has(o.uuid))continue;avatars.add(o.uuid);}
       const id=key+':'+o.id,parent=o.parent?key+':'+o.parent:0;
       // Local offsets apply to the linkset root only, not child-local motion.
       const pos=o.parent?o.pos:[o.pos[0]+offset[0],o.pos[1]+offset[1],o.pos[2]];
       items.set(id,{...o,id,parent,pos,regionKey:key});
     }
   }
   return {items};
 }
 received(){let n=this.objects.items.size;for(const {store} of this.neighbors.values())n+=store.items.size;return n;}

 sculpt(id,data){if(data===undefined){this.sculpts.delete(id);for(const key of this.sculptGeometry.keys())if(key.startsWith(id+':'))this.sculptGeometry.delete(key);}else this.sculpts.set(id,data);this.dirty=true;}
 material(kind,id,data){const map=kind==='legacy'?this.legacy:this.pbr;if(data===undefined)map.delete(id);else map.set(id,data);this.dirty=true;}
 mesh(id,data){if(data===undefined)this.meshes.delete(id);else this.meshes.set(id,data);this.dirty=true;}
 demand(opts){return collectAssetDemand(this.combined(opts.agent),{...opts,meshes:this.meshes,legacy:this.legacy,pbr:this.pbr,sculpts:this.sculpts});}
 build(opts,force=false){
   if(!this.dirty&&!force)return {type:'idle',received:this.received()};
   this.dirty=false;const start=performance.now();
   const requests=new Map(),store=this.combined(opts.agent),items=mapEntities(store);
   const result=buildTexturedObjects(store,opts.width,opts.height,{...opts,completeScene:true,vertexCache:this.vertexCache,lodState:this.lodState,primCore:this.primCore,meshes:this.meshes,legacy:this.legacy,pbr:this.pbr,sculpts:this.sculpts,sculptGeometry:this.sculptGeometry,request(kind,id,priority,region){const key=kind+id,old=requests.get(key);if(!old||priority<old.priority)requests.set(key,{kind,id,priority,...(region?{region}: {})});}});
   const next=new Map(),transfer=[];
   for(const batch of result.batches){
      const old=this.previous.get(batch.id),verts=batch.vertices;
      let same=!!old&&old.length===verts.length;
      if(same){const a=new Uint32Array(old.buffer),b=new Uint32Array(verts.buffer);for(let i=0;i<a.length;i++){if(a[i]!==b[i]){same=false;break;}}}
      if(same){next.set(batch.id,old);batch.vertices=null;}
      else{next.set(batch.id,verts.slice());transfer.push(verts.buffer);}
   }
   this.previous=next;
   return {type:'scene',result,items,requests:[...requests.values()].sort((a,b)=>a.priority-b.priority),received:this.objects.items.size,buildMs:Math.round(performance.now()-start),transfer};
 }
}





