import {SceneEngine} from './scene-engine.mjs';
const engine=new SceneEngine();
self.onmessage=({data})=>{
 try{
  if(data.type==='packets')engine.packets(data.events);
  else if(data.type==='mesh')engine.mesh(data.id,data.mesh);
  else if(data.type==='sculpt')engine.sculpt(data.id,data.sculpt);
  else if(data.type==='build'){
   const message=engine.build(data.options,data.force);
   const transfer=message.transfer??[];delete message.transfer;
   self.postMessage(message,transfer);
  }
 }catch(error){self.postMessage({type:'error',message:String(error.message??error)});}
};
