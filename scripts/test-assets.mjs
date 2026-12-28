import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {decodeMesh,AssetLoader} from '../web/assets.mjs';
import {buildTexturedObjects,textureFaces,ObjectStore} from '../web/objects.mjs';
const bytes=(s)=>Buffer.from(s),int=n=>{const b=Buffer.alloc(4);b.writeInt32BE(n);return b;},real=n=>{const b=Buffer.alloc(8);b.writeDoubleBE(n);return b;},cat=(...a)=>Buffer.concat(a);
function llsd(v){if(Buffer.isBuffer(v))return cat(bytes('b'),int(v.length),v);if(Array.isArray(v))return cat(bytes('['),int(v.length),...v.map(llsd),bytes(']'));if(typeof v==='number')return Number.isInteger(v)?cat(bytes('i'),int(v)):cat(bytes('r'),real(v));if(typeof v==='object')return cat(bytes('{'),int(Object.keys(v).length),...Object.entries(v).flatMap(([k,x])=>[bytes('k'),int(k.length),bytes(k),llsd(x)]),bytes('}'));throw Error('fixture type');}
const u16=(...values)=>{const b=Buffer.alloc(values.length*2);values.forEach((v,i)=>b.writeUInt16LE(v,i*2));return b;};
const a=deflateSync(llsd([{Position:u16(0,0,0,65535,0,0,0,65535,0),TexCoord0:u16(0,0,65535,0,0,65535),TriangleList:u16(0,1,2),PositionDomain:{Min:[-.5,-.5,-.5],Max:[.5,.5,.5]}}]));
const raw=cat(bytes('<?llsd/binary?>\n'),llsd({high_lod:{offset:0,size:a.length}}),a);
const decoded=await decodeMesh(raw);assert.equal(decoded.triangles,1);assert.deepEqual([...decoded.faces[0].positions],[-.5,-.5,-.5,.5,-.5,-.5,-.5,.5,-.5]);assert.deepEqual([...decoded.faces[0].uv],[0,0,1,0,0,1]);await assert.rejects(decodeMesh(raw.subarray(0,raw.length-1)));
const texture=Buffer.alloc(16,3),alt=Buffer.alloc(16,4),te=cat(texture,Buffer.from([2]),alt,Buffer.from([0]),Buffer.alloc(4),Buffer.from([0]));
const faces=textureFaces(te);assert.equal(faces[0].id,texture.toString('hex'));assert.equal(faces[1].id,alt.toString('hex'));assert.equal(faces[0].color[3],1);
const store=new ObjectStore();store.items.set(10,{id:10,pcode:9,state:0,scale:[2,2,2],pos:[100,100,25],rot:[0,0,0,1],parent:0,sculpt:true,meshId:'abc',faces});
const reqs=[],res=buildTexturedObjects(store,256,256,{meshes:new Map([['abc',decoded]]),request:(...a)=>reqs.push(a)});
assert.equal(res.meshCount,1);assert.equal(res.proxies,0);assert.equal(res.batches.length,1);assert.equal(res.batches[0].vertices.length,27);assert.equal(res.batches[0].id,texture.toString('hex'));assert(reqs.some(r=>r[0]==='texture'));assert(res.batches[0].vertices.every(Number.isFinite));
console.log('Mesh binary LLSD, zlib, UV, per-face textures and real vertex batches passed');


// Loader starts the highest priority resources first, de-duplicates and bounds
// concurrent transfers, and does not add a per-asset idle delay.
const started=[], completed=[], releases=[];
const loader=new AssetLoader({},kind=>completed.push(kind),()=>{},2);
loader.ready=true;
loader.fetch=async(kind,id)=>{started.push(id);await new Promise(r=>releases.push(r));};
const ids=[1,2,3,4].map(n=>n.toString(16).padStart(32,'0'));
loader.request('texture',ids[0],100);
loader.request('texture',ids[1],20);
loader.request('mesh',ids[2],5);
loader.request('texture',ids[0],0);
loader.request('texture',ids[3],50);
await new Promise(r=>setImmediate(r));
assert.deepEqual(started,[ids[0],ids[2]]);
assert.equal(loader.active,2);
releases.shift()();await new Promise(r=>setImmediate(r));
assert.deepEqual(started,[ids[0],ids[2],ids[1]]);
assert.equal(loader.pending.size,3);
assert.deepEqual(completed,['texture']);
while(releases.length){releases.shift()();await new Promise(r=>setImmediate(r));}
assert.equal(loader.pending.size,0);
loader.stop();
console.log('Asset priority, deduplication and immediate bounded queue dispatch passed');


// A crowded region must not request or build objects outside draw distance.
const crowded=new ObjectStore();
for(let i=0;i<5000;i++){
 const near=i<100, x=near?100+i*.01:240;
 crowded.items.set(i+1,{id:i+1,pcode:9,state:0,scale:[2,2,2],pos:[x,100,25],rot:[0,0,0,1],parent:0,sculpt:true,meshId:'abc',faces});
}
const begin=performance.now(), all=buildTexturedObjects(crowded,256,256,{meshes:new Map([['abc',decoded]])}), fullTime=performance.now()-begin;
const start=performance.now(), close=buildTexturedObjects(crowded,256,256,{meshes:new Map([['abc',decoded]]),view:{eye:[100,100,25],anchor:[100,100,25],at:[1,0,0],far:64}}), closeTime=performance.now()-start;
assert.equal(all.rendered,5000);assert.equal(close.rendered,100);assert.equal(close.culled,4900);
console.log('Draw-distance fixture: '+all.rendered+' → '+close.rendered+' objects; local geometry '+fullTime.toFixed(1)+' → '+closeTime.toFixed(1)+' ms (synthetic only)');
const replacement=new AssetLoader({},()=>{},()=>{},1);
replacement.ready=true;replacement.fetch=async()=>{};
replacement.beginFrame();replacement.request('texture',ids[0],0);replacement.endFrame();
replacement.beginFrame();replacement.request('texture',ids[1],0);replacement.endFrame();
assert(!replacement.pending.has('texture'+ids[0]));assert(replacement.pending.has('texture'+ids[1]));replacement.stop();
console.log('Obsolete queued resources removed when the camera changes');

import {sculptMesh} from '../web/sculpt.mjs';

const pixels=new Uint8ClampedArray(8*8*4);
for(let y=0;y<8;y++)for(let x=0;x<8;x++){const i=(y*8+x)*4;pixels.set([x*36,y*36,128,255],i);}
const image={width:8,height:8,pixels},plane=sculptMesh(image,3,8),sphere=sculptMesh(image,1,8);
assert.equal(plane.triangles,128);assert.equal(plane.faces[0].positions[0],-.5);
assert.deepEqual([...sphere.faces[0].positions.slice(0,3)],[...sphere.faces[0].positions.slice(8*3,9*3)]);
const sc=new ObjectStore();sc.items.set(1,{id:1,pcode:9,state:0,scale:[2,2,2],pos:[100,100,25],rot:[0,0,0,1],parent:0,sculpt:true,sculptId:'map',sculptType:3,faces});
const rendered=buildTexturedObjects(sc,256,256,{sculpts:new Map([['map',image]]),position:[99,100,25]});
assert.equal(rendered.sculptCount,1);assert.equal(rendered.proxies,0);assert(rendered.triangles>0);
const ordinary=new ObjectStore();ordinary.items.set(1,{id:1,pcode:9,state:0,scale:[2,2,2],pos:[100,100,25],rot:[0,0,0,1],parent:0,sculpt:false,form:{path:16,profile:1,begin:2000,end:3000,args:[150,100,20,0,25,0,0,0,0,0,0],profileBegin:0,profileEnd:0,hollow:0},faces});
const complex=buildTexturedObjects(ordinary,256,256);assert.equal(complex.primCount,1);assert.equal(complex.proxies,0);assert(complex.batches.every(b=>b.vertices.every(Number.isFinite)));
console.log('Real RGB sculpt map stitching and deformed straight prim fixtures passed');

// Busy server responses must not permanently fail an asset or consume its
// ordinary retry allowance. Simulate several 503 responses, then completion.
const busyLoader=new AssetLoader({},()=>{},()=>{},1);busyLoader.ready=true;let attempts=0;
busyLoader.fetch=async()=>{if(++attempts<4){const e=Error('busy');e.busy=true;throw e;}busyLoader.textures.set(ids[0],true);};
busyLoader.request('texture',ids[0],0);
for(let i=0;i<4;i++){await new Promise(r=>setImmediate(r));assert.equal(busyLoader.failures,0);if(i<3){assert.equal(busyLoader.pending.size,1);clearTimeout(busyLoader.pauseTimer);busyLoader.pauseTimer=0;busyLoader.pauseUntil=0;busyLoader.schedule();}}
assert.equal(busyLoader.textures.get(ids[0]),true);assert.equal(busyLoader.busyCount,3);busyLoader.stop();
console.log('Busy CAPS responses safely deferred without false unavailable assets');
const translucentFaces=faces.map(f=>({...f,color:[1,1,1,.4]}));
sc.items.get(1).faces=translucentFaces;
const alphaResult=buildTexturedObjects(sc,256,256,{sculpts:new Map([['map',image]]),position:[99,100,25]});
assert(alphaResult.batches[0].hasAlpha);
assert(Math.abs(alphaResult.batches[0].vertices[6]-.4)<1e-6);
console.log('Per-face opacity survives scene construction and flags translucent batches');
