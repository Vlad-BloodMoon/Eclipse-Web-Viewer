import {NeighborTerrain} from './neighbor-terrain.mjs';
let modulePromise;
const terrain=new NeighborTerrain(async()=>{
  modulePromise??=fetch('./eclipse_core.wasm').then(r=>{if(!r.ok)throw Error('Missing terrain decoder');return r.arrayBuffer();}).then(bytes=>WebAssembly.compile(bytes));
  const module=await modulePromise;
  return (await WebAssembly.instantiate(module)).exports;
});
let chain=Promise.resolve();
self.onmessage=({data})=>{
 chain=chain.then(async()=>{
   if(data.type==='packets')await terrain.packets(data.events);
   else if(data.type==='build'){
     const tiles=terrain.build(data.width,data.height,data.view);
     self.postMessage({type:'terrain',tiles},tiles.map(t=>t.vertices.buffer));
   }
 }).catch(error=>self.postMessage({type:'error',message:String(error.message??error)}));
}
