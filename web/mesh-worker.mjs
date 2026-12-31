import {decodeMesh} from './assets.mjs';
import {packMesh,unpackMesh} from './mesh-cache.mjs';
self.onmessage=async({data})=>{
 try{
  const mesh=data.cached?unpackMesh(data.raw):await decodeMesh(new Uint8Array(data.raw)),transfer=[];
  if(!mesh)throw Error('Invalid decoded mesh cache');
  const record=data.persist&&!data.cached?packMesh(mesh):null;if(record)transfer.push(record);
  for(const level of [mesh,...mesh.alternatives])for(const face of level.faces)if(face){transfer.push(face.positions.buffer,face.uv.buffer,face.indices.buffer);if(face.normals)transfer.push(face.normals.buffer);}
  self.postMessage({id:data.id,mesh,record},transfer);
 }catch(error){self.postMessage({id:data.id,error:String(error.message??error)});}
};
