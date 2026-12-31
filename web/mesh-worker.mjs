import {decodeMesh} from './assets.mjs';
self.onmessage=async({data})=>{
 try{
  const mesh=await decodeMesh(new Uint8Array(data.raw)),transfer=[];
  for(const level of [mesh,...mesh.alternatives])for(const face of level.faces)if(face){transfer.push(face.positions.buffer,face.uv.buffer,face.indices.buffer);if(face.normals)transfer.push(face.normals.buffer);}
  self.postMessage({id:data.id,mesh},transfer);
 }catch(error){self.postMessage({id:data.id,error:String(error.message??error)});}
};
