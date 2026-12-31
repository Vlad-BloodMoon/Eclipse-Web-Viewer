import assert from 'node:assert/strict';
import {AgentPoseReader,ObjectStore,buildObjects,mapEntities} from '../web/objects.mjs';
import {SceneEngine} from '../web/scene-engine.mjs';
const u8=n=>Buffer.from([n]),u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b;},u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;},vec=(...v)=>{const b=Buffer.alloc(4*v.length);v.forEach((n,i)=>b.writeFloatLE(n,i*4));return b;},cat=(...a)=>Buffer.concat(a),bin=(b,n)=>cat(n===1?u8(b.length):n===2?u16(b.length):u32(b.length),b);
const head=cat(Buffer.alloc(10),u8(1));
const args=Buffer.from([100,100,0,0,0,0,0,0,0,0,0]),te=cat(Buffer.alloc(17),Buffer.from([0,255,255,0]));
const full=(id,parent=0)=>cat(u32(id),u8(0),Buffer.alloc(20),Buffer.from([9,0,0]),vec(2,2,2),bin(cat(vec(10,20,25),Buffer.alloc(48)),1),u32(parent),u32(0),Buffer.from([16,1]),u16(0),u16(0),args,Buffer.alloc(6),bin(te,2),Buffer.alloc(1+2+2+1+4+1+1),bin(u8(0),1),Buffer.alloc(66));
const compressed=(id,parent=0)=>cat(Buffer.alloc(16),u32(id),Buffer.from([9,0]),Buffer.alloc(6),vec(2,2,2),vec(2,0,0),vec(0,0,0),u32(parent?32:0),Buffer.alloc(16),parent?u32(parent):Buffer.alloc(0),u8(0),u8(16),u16(0),u16(0),args,u8(1),Buffer.alloc(6),bin(te,4));
const s=new ObjectStore();
assert(s.apply(12,cat(head,full(1))));
assert(!s.apply(12,cat(head,full(1))));
assert(s.apply(13,cat(head,u32(0),bin(compressed(2,1),2))));
assert.equal(s.items.size,2);assert.equal(s.errors,0);assert.equal(mapEntities(s).length,2);assert.deepEqual(mapEntities(s).find(o=>o.id===2).pos,[12,20,25]);
const b=buildObjects(s,256,256);assert.equal(b.rendered,2);assert.equal(b.proxies,0);assert(b.vertices.length>0);assert(b.vertices.every(Number.isFinite));
assert.equal(Math.max(...Array.from(b.vertices).filter((_,i)=>i%6===0)),-114.5);
const terse=cat(u32(1),u8(0),u8(0),vec(20,30,40),Buffer.alloc(12),u16(32768),u16(32768),u16(32768),u16(65535),Buffer.alloc(6));
assert(s.apply(15,cat(head,bin(terse,1),u16(0))));assert.equal(s.items.get(1).pos[0],20);
assert(s.apply(16,cat(u8(1),u32(1))));assert.equal(s.items.size,0);
assert(!s.apply(12,head));assert.equal(s.errors,1);
const avatar={id:99,uuid:'a',pcode:47,state:0,parent:0,pos:[30,40,25],rot:[0,0,0,1],scale:[.5,.5,1.8],rgba:[1,1,1,1]};s.items.set(99,avatar);assert.equal(buildObjects(s,256,256,{agent:'a'}).avatars,1);assert.equal(buildObjects(s,256,256,{markers:false}).vertices.length,0);assert.equal(mapEntities(s)[0].uuid,'a');
console.log('Full, compressed, terse, linked geometry, map, avatar marker and malformed packet tests passed');


// Scene engine sends only changed batches and never rebuilds an unchanged scene.
const engine=new SceneEngine(), packet={messageId:12,data:cat(head,full(1)).toString('base64')};
const options={width:256,height:256,position:[10,20,25],bounds:true,markers:true};
engine.packets([packet]);let first=engine.build(options);
assert.equal(first.type,'scene');assert.equal(first.result.rendered,1);assert(first.result.batches[0].vertices instanceof Float32Array);
assert.equal(first.transfer.length,1);
engine.packets([packet]);assert.equal(engine.build(options).type,'idle');
const unchanged=engine.build(options,true);assert.equal(unchanged.result.batches[0].vertices,null);assert.equal(unchanged.transfer.length,0);
engine.packets([{messageId:15,data:cat(head,bin(terse,1),u16(0)).toString('base64')}]);assert.equal(engine.build(options).transfer.length,1);
engine.packets([{messageId:16,data:cat(u8(1),u32(1)).toString('base64')}]);assert.equal(engine.build(options).result.batches.length,0);
console.log('Background scene engine: static batch reuse, changed geometry and removal passed');
// Execute the real browser-worker module in a Node worker thread with a
// minimal Web Worker message adapter, checking transferable batches.
const {Worker}=await import('node:worker_threads');
const workerUrl=new URL('../web/scene-worker.mjs',import.meta.url).href;
const source=`const {parentPort}=require('node:worker_threads'); global.self={postMessage:(m,t)=>parentPort.postMessage(m,t)}; import(${JSON.stringify(workerUrl)}).then(()=>{parentPort.on('message',data=>self.onmessage({data}));parentPort.postMessage({type:'ready'});});`;
const worker=new Worker(source,{eval:true});
const next=()=>new Promise((resolve,reject)=>{worker.once('message',resolve);worker.once('error',reject);});
try{
 assert.equal((await next()).type,'ready');
 worker.postMessage({type:'packets',events:[packet]});worker.postMessage({type:'build',options,force:true,earlyDemand:true});
 const early=await next();assert.equal(early.type,'demand');assert(Array.isArray(early.requests));
 const result=await next();assert.equal(result.type,'scene');assert.equal(result.result.rendered,1);assert(result.result.batches[0].vertices.length>0);
 worker.postMessage({type:'build',options,force:true});assert.equal((await next()).result.batches[0].vertices,null);
}finally{await worker.terminate();}
console.log('Worker message transport and transferable vertex batches passed');

 // Multi-region scene: identical local IDs remain independent, nested prims
 // retain local transforms, and removal deletes only the neighbor's geometry.
const multi=new SceneEngine(), key='0000040000000800';
multi.packets([packet,{type:'neighbor-region',regionKey:key,offset:[512,0]},
 {type:'neighbor-objects',regionKey:key,...packet},
 {type:'neighbor-objects',regionKey:key,messageId:13,data:cat(head,u32(0),bin(compressed(2,1),2)).toString('base64')}]);
let world=multi.build({...options,width:512,view:{eye:[256,20,25],at:[1,0,0],far:1024}});
assert.equal(world.result.rendered,3);
assert.deepEqual(world.items.find(o=>o.id===1).pos,[10,20,25]);
assert.deepEqual(world.items.find(o=>o.id===key+':1').pos,[522,20,25]);
assert.deepEqual(world.items.find(o=>o.id===key+':2').pos,[524,20,25]);
assert(world.result.batches.some(b=>Array.from(b.vertices).some((n,i)=>i%b.stride===0&&n>250)));
assert(multi.combined().items.get(key+':1').regionKey===key);
multi.packets([{type:'neighbor-objects',regionKey:key,messageId:16,data:cat(u8(1),u32(1)).toString('base64')}]);
assert.equal(multi.build(options).result.rendered,1);
multi.packets([{type:'neighbor-remove',regionKey:key}]);
assert.equal(multi.build(options).items.length,1);
console.log('Neighbor objects use separate local IDs, linksets and real world offsets');

{
 const {FaceVertexCache,collectAssetDemand,buildTexturedObjects}=await import('../web/objects.mjs');
 const o={id:100,pcode:9,state:0,scale:[2,2,2],pos:[10,20,25],rot:[0,0,0,1],parent:0,sculpt:true,meshId:'b'.repeat(32),faces:[{id:'a'.repeat(32),color:[1,1,1,1],su:1,sv:1,ou:0,ov:0,rotation:0}]};
 const mesh={triangles:1,faces:[{positions:new Float32Array([0,0,0,1,0,0,0,1,0]),uv:new Float32Array([0,0,1,0,0,1]),indices:new Uint16Array([0,1,2])}]};
 const store=new ObjectStore();store.items.set(o.id,o);
 const cache=new FaceVertexCache(1024),options={meshes:new Map([[o.meshId,mesh]]),vertexCache:cache,completeScene:true};
 const bake=()=>buildTexturedObjects(store,256,256,options).batches[0].vertices;
 const initial=bake();assert.deepEqual(bake(),initial);assert.equal(cache.hits,1);
 o.pos=[11,20,25];assert.notDeepEqual(bake(),initial);assert.equal(cache.hits,1);
 const moved=bake();o.faces[0].ou=.2;assert.notDeepEqual(bake(),moved);
 assert(collectAssetDemand(store,options).some(r=>r.id===o.meshId));store.items.clear();buildTexturedObjects(store,256,256,options);assert.equal(cache.bytes,0);
 console.log('Face vertex cache: movement, texture transform, removal and early asset demand passed');
}

const ownPacket=full(42);ownPacket[25]=47;ownPacket.fill(0x12,5,21);
const reader=new AgentPoseReader('12'.repeat(16));
assert.deepEqual(reader.apply(12,cat(Buffer.alloc(10),u8(2),full(7),ownPacket)),[10,20,25]);
const avatarTerse=id=>cat(u32(id),u8(0),u8(1),Buffer.alloc(16),vec(11,21,26),Buffer.alloc(12),u16(32768),u16(32768),u16(32768),u16(65535),Buffer.alloc(6));
assert.equal(reader.apply(15,cat(head,bin(avatarTerse(7),1),u16(0))),null);
assert.deepEqual(reader.apply(15,cat(head,bin(avatarTerse(42),1),u16(0))),[11,21,26]);
assert.equal(reader.apply(15,cat(head,bin(terse,1),u16(0))),null);
reader.apply(16,cat(u8(1),u32(42)));assert.equal(reader.position,null);
console.log('Independent authoritative avatar pose: filtered full, terse and kill packets passed');
