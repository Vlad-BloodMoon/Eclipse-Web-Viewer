import {ObjectStore,buildTexturedObjects,mapEntities} from './objects.mjs';

// Worker-owned scene state. Exact batch comparison means unchanged static
// buffers are not transferred or re-uploaded even when avatars move.
export class SceneEngine {
 constructor(){this.objects=new ObjectStore();this.meshes=new Map();this.legacy=new Map();this.pbr=new Map();this.sculpts=new Map();this.sculptGeometry=new Map();this.previous=new Map();this.dirty=true;}
 packets(events){for(const e of events){if(this.objects.apply(e.messageId,Uint8Array.from(atob(e.data),c=>c.charCodeAt(0))))this.dirty=true;}}
 sculpt(id,data){if(data===undefined){this.sculpts.delete(id);for(const key of this.sculptGeometry.keys())if(key.startsWith(id+':'))this.sculptGeometry.delete(key);}else this.sculpts.set(id,data);this.dirty=true;}
 material(kind,id,data){const map=kind==='legacy'?this.legacy:this.pbr;if(data===undefined)map.delete(id);else map.set(id,data);this.dirty=true;}
 mesh(id,data){if(data===undefined)this.meshes.delete(id);else this.meshes.set(id,data);this.dirty=true;}
 build(opts,force=false){
   if(!this.dirty&&!force)return {type:'idle',received:this.objects.items.size};
   this.dirty=false;const start=performance.now();
   const requests=new Map(),items=mapEntities(this.objects);
   const result=buildTexturedObjects(this.objects,opts.width,opts.height,{...opts,primCore:this.primCore,meshes:this.meshes,legacy:this.legacy,pbr:this.pbr,sculpts:this.sculpts,sculptGeometry:this.sculptGeometry,request(kind,id,priority){const key=kind+id,old=requests.get(key);if(!old||priority<old.priority)requests.set(key,{kind,id,priority});}});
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




