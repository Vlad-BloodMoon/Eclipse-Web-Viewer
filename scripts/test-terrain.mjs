import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dimensions, loadTerrain, sceneData } from '../web/terrain.mjs';
assert.deepEqual(dimensions(256*256*4),{width:256,height:256});
assert.deepEqual(dimensions(512*256*4,'512'),{width:512,height:256});
assert.throws(()=>dimensions(512*256*4));
assert.throws(()=>dimensions(10));
assert.throws(()=>dimensions(4096*4096*4));
const {instance}=await WebAssembly.instantiate(await readFile(new URL('../dist/eclipse_core.wasm',import.meta.url)));
const core=instance.exports;
assert.equal(core.scene_load_fixture(),63*63*6);
let scene=sceneData(core);
assert.equal(scene.width,64);
assert.ok(scene.max>scene.min);
assert.ok(scene.vertices.every(Number.isFinite));
const raw=new ArrayBuffer(256*256*4);
const view=new DataView(raw);
for(let y=0;y<256;y++)for(let x=0;x<256;x++)view.setFloat32((y*256+x)*4,(x+y)/10,true);
loadTerrain(core,raw,256,256);
scene=sceneData(core);
assert.deepEqual([scene.width,scene.height,scene.min,scene.max],[256,256,0,51]);
assert.equal(scene.count,255*255*6);
assert.ok(scene.vertices.every(Number.isFinite));
assert.deepEqual(Array.from(scene.vertices.slice(0,3)),[-127.5,0,127.5]);
view.setFloat32(0,NaN,true);
assert.throws(()=>loadTerrain(core,raw,256,256));
assert.equal(sceneData(core).count,255*255*6);
console.log('Protocol fixture and R32 browser/WASM import verified.');

// Same LayerData fixture used by the mock UDP simulator.
assert.equal(core.live_terrain_begin(512,256),1);
const packet=Buffer.from('CAEQTBEAAMhBAAAAJhA=','base64');
const pointer=core.terrain_prepare_input(packet.length);
new Uint8Array(core.memory.buffer,pointer,packet.length).set(packet);
assert.equal(core.live_terrain_push(76),1);
assert.equal(core.live_terrain_received(),256);
assert.ok(core.live_terrain_rebuild()>0);
scene=sceneData(core);
assert.equal(scene.width,512);
assert.equal(scene.height,256);
assert.equal(scene.min,25);
assert.equal(scene.max,25);
console.log('Live packet terrain reconstruction verified.');


// Exercise the actual Rust/WASM LLVolume bridge and the real scene batch path.
const {PrimCore,packShape}=await import('../web/prim-core.mjs');
const {ObjectStore,buildTexturedObjects}=await import('../web/objects.mjs');
const prim=new PrimCore(core);
const make=(path,profile,args=[100,100,0,0,0,0,0,0,0,0,0],options={})=>({path,profile,begin:0,end:0,args,profileBegin:0,profileEnd:0,hollow:0,...options});
const boxForm=make(16,1),box=prim.volume(boxForm,3);
assert.equal(box.faces.length,6);assert(box.triangles>=12);
assert.equal(box,prim.volume(boxForm,3));assert.equal(packShape(boxForm).length,23);
for(const [path,profile] of [[16,0],[16,3],[32,5],[32,0],[32,1],[32,3],[33,0],[48,0],[128,1]]){
 const args=path===32&&profile!==5||path===33||path===48?[100,175,0,0,0,0,0,0,0,0,0]:[100,100,0,0,0,0,0,0,0,0,0];
 const mesh=prim.volume(make(path,profile,args),3);assert(mesh?.triangles>0,'Missing path '+path+' profile '+profile);
 for(const face of mesh.faces){assert.equal(face.positions.length,face.normals.length);assert.equal(face.uv.length,face.positions.length/3*2);assert(face.positions.every(Number.isFinite));assert(face.normals.every(Number.isFinite));assert(face.uv.every(Number.isFinite));assert(face.indices.every(i=>i<face.positions.length/3));}
}
const twisted=make(32,0x20,[110,175,20,236,30,246,15,20,236,20,10],{begin:2000,end:3000,profileBegin:5000,profileEnd:5000,hollow:20000});
assert(prim.volume(twisted,3)?.triangles>0);
const w=64,h=32,pixels=new Uint8ClampedArray(w*h*4);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){let k=(y*w+x)*4;pixels[k]=Math.round(255*x/(w-1));pixels[k+1]=Math.round(255*y/(h-1));pixels[k+2]=Math.round(64+120*x/(w-1));pixels[k+3]=255;}
const img={width:w,height:h,pixels},sculpt=prim.sculpt('p',img,3,3),mirror=prim.sculpt('p',img,3|128,3);
assert(sculpt?.triangles>0);assert(mirror?.triangles>0);
const bounds=m=>m.faces.flatMap(f=>Array.from(f.positions));
assert.notDeepEqual(bounds(sculpt),bounds(mirror));assert.equal(prim.sculpt('bad',{width:w,height:h,pixels:[]},3,3),null);
const sceneStore=new ObjectStore(),white={id:'',color:[1,1,1,1],su:1,sv:1,ou:0,ov:0,rotation:0,fullbright:false};
let obj={id:1,pcode:9,state:0,scale:[2,2,2],pos:[100,100,25],rot:[0,0,0,1],parent:0,form:twisted,faces:[white],rgba:[1,1,1,1]};
sceneStore.items.set(1,obj);sceneStore.items.set(2,{...obj,id:2,form:boxForm,pos:[104,100,25]});
const result=buildTexturedObjects(sceneStore,256,256,{primCore:prim,bounds:false,position:[100,100,25],limit:20000});
assert.equal(result.primCount,2);assert.equal(result.shapeBounds,0);assert.equal(result.meshCount,0);assert(result.batches.every(b=>b.vertices.every(Number.isFinite)));
assert.equal(prim.volume(make(255,1),3),null);
console.log('Real LLVolume WASM: face counts, curved/deformed/hollow shapes, normals/UV, rectangular sculpt, mirror, cache and scene integration verified.');

const {NeighborTerrain,terrainStep,terrainTranslation}=await import('../web/neighbor-terrain.mjs');
const wasm=await WebAssembly.compile(await readFile(new URL('../dist/eclipse_core.wasm',import.meta.url)));
const neighbors=new NeighborTerrain(async()=> (await WebAssembly.instantiate(wasm)).exports);
const east={type:'neighbor-region',regionKey:'0000040000000800',generation:1,width:256,height:256,offset:[512,0]};
const north={type:'neighbor-region',regionKey:'0000020000000900',generation:2,width:512,height:256,offset:[0,256]};
await neighbors.packets([east,north,...[east,north].map(r=>({type:'neighbor-terrain',regionKey:r.regionKey,generation:r.generation,layer:76,data:packet.toString('base64')}))]);
assert.deepEqual(terrainTranslation(east,512,256),[384,0]);
assert.deepEqual(terrainTranslation(north,512,256),[0,-256]);
assert.equal(terrainStep(0),1);assert.equal(terrainStep(400),4);
const tiles=neighbors.build(512,256,{eye:[500,128,25],at:[1,0,0],far:512});
assert.equal(tiles.length,2);
const e=tiles.find(t=>t.regionKey===east.regionKey), n=tiles.find(t=>t.regionKey===north.regionKey);
assert.deepEqual(Array.from(e.vertices.slice(0,3)),[256.5,25,127.5]);
assert.deepEqual(Array.from(n.vertices.slice(0,3)),[-255.5,25,-128.5]);
assert.equal(e.received,256);assert.equal(n.received,256);
assert.equal(neighbors.build(512,256,{eye:[500,128,25],far:512}).length,0);
await neighbors.packets([{type:'neighbor-remove',regionKey:east.regionKey,generation:1}]);
assert(!neighbors.regions.has(east.regionKey));assert(neighbors.regions.has(north.regionKey));
assert.equal(sceneData(core).width,512);
console.log('Real neighbor terrain WASM: independent decoders, varregion offsets, LOD and removal verified.');

