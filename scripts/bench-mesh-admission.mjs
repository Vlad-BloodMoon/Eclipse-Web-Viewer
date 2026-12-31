import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {AssetLoader} from '../web/assets.mjs';

// Scheduling-only model using Welcome's asset counts, no actual grid assets.
// 50 ms headers / 72 ms body scaled 10:1 for a fast deterministic regression.
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function run(Loader,concurrency=6){
 const loader=new Loader({},()=>{},()=>{},concurrency,true,null,{workers:4});
 loader.ready=true;const start=performance.now();
 let peak=0,meshCount=0,textureCount=0,completed=0,mesh90=0,first100=0;
 loader.networkResponse=async()=>{peak=Math.max(peak,loader.networkActive);await pause(5);return new Response(Uint8Array.of(1));};
 loader.readBody=async response=>{await pause(7);return response.arrayBuffer();};
 loader.fetch=async(kind,id)=>{
   await loader.rawAsset(kind,id);
   loader.map(kind).set(id,true);
   if(kind==='mesh'&&++meshCount===Math.ceil(574*.9))mesh90=performance.now()-start;
   if(kind==='texture')textureCount++;
   if(++completed===100)first100=meshCount;
 };
 loader.beginFrame();
 let serial=0;
 for(const [kind,count,offset] of [['texture',846,0],['mesh',574,25],['sculpt',116,30],['pbr',64,10]]){
   for(let i=0;i<count;i++)loader.request(kind,(++serial).toString(16).padStart(32,'0'),offset+i%60);
 }
 loader.endFrame();
 while(completed<1600&&performance.now()-start<20000)await pause(20);
 const result={first100,mesh90:Math.round(mesh90),total:Math.round(performance.now()-start),peak,completed,meshCount,textureCount};
 loader.stop();return result;
}
const current=await run(AssetLoader);
assert.equal(current.completed,1600);assert.equal(current.meshCount,574);assert.equal(current.textureCount,846);
assert.equal(current.peak,6);assert.ok(current.first100>=45,'geometry must not starve under texture demand');
console.log('Mesh-first admission (same six slots):',current);
const wide=await run(AssetLoader,10);
assert.equal(wide.completed,1600);assert.equal(wide.peak,10);assert.ok(wide.total<current.total*.85);
console.log('Mesh-first admission (ten slots):',wide);
if(process.argv[2]){
 const old=await import(pathToFileURL(resolve(process.argv[2])));
 const baseline=await run(old.AssetLoader);
 console.log('Baseline:',baseline);
 assert.ok(current.mesh90<baseline.mesh90,'mesh completion should improve under mixed demand');
}
