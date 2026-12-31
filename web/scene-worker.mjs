import {SceneEngine} from './scene-engine.mjs';
import {loadPrimCore} from './prim-core.mjs';
const engine=new SceneEngine();
// In a real browser, do not silently fall back to the old approximate mesher.
let corePromise;
self.onmessage=async({data})=>{
 try{
  if(data.type==='packets')engine.packets(data.events);
  else if(data.type==='mesh')engine.mesh(data.id,data.mesh);
  else if(data.type==='material')engine.material(data.kind,data.id,data.material);
  else if(data.type==='sculpt')engine.sculpt(data.id,data.sculpt);
  else if(data.type==='build'){
   if(data.earlyDemand&&(engine.dirty||data.force))self.postMessage({type:'demand',requests:engine.demand(data.options)});
   if(typeof self.location!=='undefined'){corePromise??=loadPrimCore();engine.primCore=await corePromise;}
   const message=engine.build(data.options,data.force);
   const transfer=message.transfer??[];delete message.transfer;
   self.postMessage(message,transfer);
  }
 }catch(error){self.postMessage({type:'error',message:String(error.message??error)});}
};
