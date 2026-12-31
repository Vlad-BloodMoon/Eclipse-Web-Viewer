import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
const modules=process.argv.slice(2);
if(!modules.length)modules.push('../web/objects.mjs');
const face={id:'a'.repeat(32),color:[1,1,1,1],su:1,sv:1,ou:0,ov:0,rotation:0,fullbright:false};
const positions=new Float32Array([-.5,-.5,0,.5,-.5,0,0,.5,0]),normals=new Float32Array([0,0,1,0,0,1,0,0,1]),uv=new Float32Array([0,0,1,0,.5,1]),indices=new Uint16Array(1500);
for(let i=0;i<indices.length;i++)indices[i]=i%3;
const mesh={triangles:500,faces:[{positions,normals,uv,indices}],alternatives:[]},meshId='b'.repeat(32);
const meshes=new Map([[meshId,mesh]]),opts={position:[0,0,0],meshes,completeScene:true,limit:360000};
let ref=null;
for(const module of modules){
 const mod=await import(module),store=new mod.ObjectStore();
 for(let i=0;i<800;i++)store.items.set(i+1,{id:i+1,pcode:9,state:0,scale:[2,2,2],pos:[i%40,Math.floor(i/40),25],rot:[0,0,0,1],parent:0,sculpt:true,meshId,faces:[face]});
 let times=[],coldMs=0;const vertexCache=mod.FaceVertexCache?new mod.FaceVertexCache():null;
 for(let run=0;run<4;run++){
  global.gc?.();const start=performance.now(),res=mod.buildTexturedObjects(store,256,256,{...opts,vertexCache});const ms=performance.now()-start;
  assert.equal(res.triangles,400000);assert.equal(res.rendered,800);
  const a=res.batches[0].vertices;if(!ref)ref=a.slice();else assert.deepEqual(a,ref);if(run)times.push(ms);else coldMs=ms;
 }
 times.sort((a,b)=>a-b);
 let demandMs=null;if(mod.collectAssetDemand){const start=performance.now(),d=mod.collectAssetDemand(store,opts);demandMs=performance.now()-start;assert(d.some(x=>x.kind==='mesh'));assert(d.some(x=>x.kind==='texture'));}
 console.log(module,JSON.stringify({triangles:400000,objects:800,coldBuildMs:Math.round(coldMs),medianRebuildMs:Math.round(times[1]),cachedFaces:vertexCache?.hits??0,demandMs:demandMs===null?null:Math.round(demandMs*10)/10}));
}
