import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {decodeMesh,AssetLoader} from '../web/assets.mjs';
import {buildTexturedObjects,textureFaces,ObjectStore} from '../web/objects.mjs';
const bytes=(s)=>Buffer.from(s),int=n=>{const b=Buffer.alloc(4);b.writeInt32BE(n);return b;},real=n=>{const b=Buffer.alloc(8);b.writeDoubleBE(n);return b;},cat=(...a)=>Buffer.concat(a);
function llsd(v){if(Buffer.isBuffer(v))return cat(bytes('b'),int(v.length),v);if(Array.isArray(v))return cat(bytes('['),int(v.length),...v.map(llsd),bytes(']'));if(typeof v==='string')return cat(bytes('s'),int(Buffer.byteLength(v)),bytes(v));if(typeof v==='boolean')return bytes(v?'1':'0');if(typeof v==='number')return Number.isInteger(v)?cat(bytes('i'),int(v)):cat(bytes('r'),real(v));if(typeof v==='object')return cat(bytes('{'),int(Object.keys(v).length),...Object.entries(v).flatMap(([k,x])=>[bytes('k'),int(k.length),bytes(k),llsd(x)]),bytes('}'));throw Error('fixture type');}
const u16=(...values)=>{const b=Buffer.alloc(values.length*2);values.forEach((v,i)=>b.writeUInt16LE(v,i*2));return b;};
const a=deflateSync(llsd([{Position:u16(0,0,0,65535,0,0,0,65535,0),TexCoord0:u16(0,0,65535,0,0,65535),TriangleList:u16(0,1,2),Normal:u16(32768,32768,65535,32768,32768,65535,32768,32768,65535),PositionDomain:{Min:[-.5,-.5,-.5],Max:[.5,.5,.5]}}]));
const raw=cat(bytes('<?llsd/binary?>\n'),llsd({high_lod:{offset:0,size:a.length}}),a);
const decoded=await decodeMesh(raw);assert.equal(decoded.triangles,1);assert.deepEqual([...decoded.faces[0].positions],[-.5,-.5,-.5,.5,-.5,-.5,-.5,.5,-.5]);assert.deepEqual([...decoded.faces[0].uv],[0,0,1,0,0,1]);assert.equal(decoded.faces[0].normals[2],1);assert.equal(decoded.faces[0].normals.length,9);await assert.rejects(decodeMesh(raw.subarray(0,raw.length-1)));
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
loader.fetch=async(kind,id)=>{started.push(id);await new Promise(r=>releases.push(r));loader.map(kind).set(id,true);};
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
assert.equal(plane.triangles,18);assert.equal(plane.faces[0].positions[0],-.5);
assert.deepEqual([...sphere.faces[0].positions.slice(0,3)],[...sphere.faces[0].positions.slice((sphere.cols-1)*3,sphere.cols*3)]);
const rectangular=sculptMesh({width:64,height:16,pixels:new Uint8ClampedArray(64*16*4)},3,16);assert(rectangular.cols>rectangular.rows);
const mirrored=sculptMesh(image,3|128,8);assert.equal(mirrored.faces[0].uv[0],1);assert.equal(mirrored.faces[0].uv[(mirrored.cols-1)*2],0);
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

{
// High/low LODs are decoded independently; a malformed high LOD cannot hide a valid lower LOD.
const twoLods=cat(bytes('<?llsd/binary?>\n'),llsd({high_lod:{offset:0,size:a.length},low_lod:{offset:a.length,size:a.length}}),a,a);
const multi=await decodeMesh(twoLods);assert.equal(multi.alternatives.length,1);assert.equal(multi.alternatives[0].lod,'low_lod');
const corrupt=Buffer.from(a);corrupt.fill(0);
const fallback=await decodeMesh(cat(bytes('<?llsd/binary?>\n'),llsd({high_lod:{offset:0,size:a.length},low_lod:{offset:a.length,size:a.length}}),corrupt,a));
assert.equal(fallback.lod,'low_lod');
const lodCrowded=new ObjectStore(),sample=store.items.get(10);
const base={...sample,pcode:9,state:0,parent:0,rot:[0,0,0,1],rgba:[1,1,1,1],faces,scale:[1,1,1]};
const form={path:16,profile:1,begin:0,end:0,args:[100,100,0,0,0,0,0,0,0,0,0],profileBegin:0,profileEnd:0,hollow:0};
for(let i=0;i<20;i++)lodCrowded.items.set(i,{...base,id:i,pos:[100+i*.1,100,25],sculpt:false,meshId:null,form});
lodCrowded.items.set(100,{...base,id:100,pos:[105,100,25],sculpt:true,meshId:'abc'});
const budget=buildTexturedObjects(lodCrowded,256,256,{meshes:new Map([['abc',multi]]),limit:40,position:[100,100,25]});
assert.equal(budget.meshCount,1);assert(budget.budgetDeferred>0);assert(budget.triangles<=40);
const hollowStore=new ObjectStore();hollowStore.items.set(1,{...base,id:1,pos:[100,100,25],meshId:null,sculpt:false,form:{...form,hollow:25000,profileBegin:5000,profileEnd:5000}});
const hollowResult=buildTexturedObjects(hollowStore,256,256,{bounds:false});
assert.equal(hollowResult.primCount,1);assert.equal(hollowResult.proxies,0);assert(hollowResult.triangles>16);assert(hollowResult.batches.every(b=>b.vertices.every(Number.isFinite)));
console.log('Mesh LOD fallback, budget priority, complete-object budget and hollow/profile-cut straight prim fixtures passed');
}

{
 const {texturePlan,mipBytes,TEXTURE_CAPACITY,TEXTURE_BUDGET}=await import('../web/texture-budget.mjs');
 let used=0;for(let i=0;i<TEXTURE_CAPACITY;i++){const p=texturePlan(2048,1024,{used,count:i,priority:i%100});assert(p,'reserve must admit all resident slots');assert(p.w>=128);assert.equal(p.w,p.h*2);assert.equal(p.bytes,mipBytes(p.w,p.h));used+=p.bytes;assert(used<=TEXTURE_BUDGET);}
 assert.equal(texturePlan(1024,1024,{used,count:TEXTURE_CAPACITY}),null);
 const small=texturePlan(32,16);assert.equal(small.reduced,false);
 console.log('Texture memory reserve: 1536 textures with complete mip chains within 256 MiB');
}
{
 const {textureFaces,circularGeometry,decodeExtraParams}=await import('../web/objects.mjs');
 const field=b=>Buffer.concat([b,Buffer.from([0])]);
 const scale=Buffer.alloc(4);scale.writeFloatLE(1);
 const material=Buffer.alloc(16,0xab),change=Buffer.alloc(16,0xcd);
 const packet=Buffer.concat([field(Buffer.alloc(16)),field(Buffer.from([0,255,255,0])),field(scale),field(scale),field(Buffer.alloc(2)),field(Buffer.alloc(2)),field(Buffer.alloc(2)),field(Buffer.from([0xe5])),field(Buffer.from([3])),field(Buffer.from([128])),material,Buffer.from([2]),change]);
 const decoded=textureFaces(packet);
 assert.deepEqual(decoded[0].color,[1,0,0,1]);assert.equal(decoded[0].bump,5);assert.equal(decoded[0].shiny,3);assert.equal(decoded[0].fullbright,true);assert.equal(decoded[0].texgen,2);assert.equal(decoded[0].media,true);assert.equal(decoded[0].glow,128/255);assert.equal(decoded[0].materialId,material.toString('hex'));assert.equal(decoded[1].materialId,change.toString('hex'));
 const form={path:32,profile:0,begin:0,end:0,args:[100,175,0,0,0,0,0,0,0,0,0],profileBegin:0,profileEnd:0,hollow:0};
 for(const profile of [0,1,3,5]){const g=circularGeometry({...form,profile,args:profile===5?[100,100,0,0,0,0,0,0,0,0,0]:form.args});assert(g.length>0);assert.equal(g.length,g.uv.length);assert.equal(g.length/3,g.faceIndices.length);assert(g.flat().every(Number.isFinite));}
 assert.equal(circularGeometry({...form,hollow:10000}),null);
 const extra=Buffer.concat([Buffer.from([1,0x80,0,18,0,0,0,1,2]),material]);assert.equal(decodeExtraParams(extra).renderMaterials[2],material.toString('hex'));
 const circularStore=new ObjectStore();circularStore.items.set(1,{id:1,pcode:9,state:0,scale:[2,2,2],pos:[100,100,25],rot:[0,0,0,1],parent:0,form,faces:decoded,renderMaterials:{0:change.toString('hex')}});
 const scene=buildTexturedObjects(circularStore,256,256,{bounds:false});assert.equal(scene.primCount,1);assert.equal(scene.solidObjects,1);assert.equal(scene.pbrMaterialCount,1);assert.equal(scene.legacyMaterialCount,1);assert.equal(scene.specialFaces,1);
 circularStore.items.get(1).form={...form,hollow:10000};const unsupported=buildTexturedObjects(circularStore,256,256,{bounds:false});assert.equal(unsupported.unsupportedShapes.torus,1);
 console.log('TextureEntry material fields and basic circular-path profile geometry passed');
}

{
 const {planarUV}=await import('../web/objects.mjs');
 assert.deepEqual(planarUV([0,.25,.25],[1,0,0],[1,2,4]),[1.5,2.5]);
 assert.deepEqual(planarUV([.25,0,.25],[0,1,0],[2,1,4]),[-.5,2.5]);
 assert.deepEqual(planarUV([.25,.25,0],[0,0,1],[2,4,1]),[1.5,2.5]);
 console.log('LLFace planar texture projection: positive X/Y/Z normals and nonuniform object scale passed');
}


{
 const {decodeLegacyMaterial,decodePbrMaterial}=await import('../web/assets.mjs');
 const {alphaPolicy,pbrUV,textureHasBlend}=await import('../web/materials.mjs');
 const id=Buffer.alloc(16,0xab),other=Buffer.alloc(16,0xcd),normal=Buffer.alloc(16,7),zero=Buffer.alloc(16);
 const material={NormMap:normal,SpecMap:zero,NormRepeatX:20000,NormRotation:5000,DiffuseAlphaMode:2,AlphaMaskCutoff:128,SpecColor:[255,128,0,255]};
 const packed=deflateSync(llsd([{ID:id,Material:material}]));
 const legacy=await decodeLegacyMaterial(packed,id.toString('hex'));
 assert.deepEqual(legacy.normal.scale,[2,1]);assert.equal(legacy.normal.rotation,.5);assert.equal(legacy.normal.id,normal.toString('hex'));assert.equal(legacy.specular.id,'');
 assert.deepEqual(alphaPolicy(legacy),{mode:3,cutoff:128/255});
 await assert.rejects(decodeLegacyMaterial(packed,other.toString('hex')));
 await assert.rejects(decodeLegacyMaterial(deflateSync(Buffer.alloc(300000)),id.toString('hex')),/too large/);
 const textureId=texture.toString('hex');
 const gltf={asset:{version:'2.0'},materials:[{pbrMetallicRoughness:{baseColorFactor:[.6,.4,.2,.3],baseColorTexture:{index:0,extensions:{KHR_texture_transform:{offset:[.1,.2],scale:[2,3],rotation:0}}},metallicFactor:.7,roughnessFactor:.4},normalTexture:{index:1},alphaMode:'MASK',alphaCutoff:.4,doubleSided:true}],textures:[{source:0},{source:1}],images:[{uri:textureId},{uri:normal.toString('hex')}]};
 const envelope=g=>cat(bytes('<?llsd/binary?>\n'),llsd({version:'1.1',type:'GLTF 2.0',data:JSON.stringify(g)}));
 // Anonymized structural reproduction of Sandbox_BM material (29 Dec 2026).
 const live={asset:{version:'2.0'},images:Array.from({length:4},()=>({uri:'11111111-1111-1111-1111-111111111111'})),materials:[{normalTexture:{index:1},occlusionTexture:{index:3},pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:0,metallicRoughnessTexture:{index:2}}}],textures:Array.from({length:4},(_,source)=>({source}))};
 const liveBytes=cat(bytes('<? LLSD/Binary ?>\n'),llsd({data:JSON.stringify(live),type:'GLTF 2.0',version:'1.1'}),Buffer.from([0]));
 const liveMaterial=decodePbrMaterial(liveBytes);
 assert.equal(liveMaterial.metallic,0);assert.equal(liveMaterial.roughness,1);
 for(const map of ['base','normal','metallicRoughness','occlusion'])assert.equal(liveMaterial[map].id,'11'.repeat(16));
 assert.throws(()=>decodePbrMaterial(cat(liveBytes,Buffer.from([0]))),/Trailing/);
 assert.throws(()=>decodePbrMaterial(cat(liveBytes.subarray(0,-1),Buffer.from([1]))),/Trailing/);
 const pbr=decodePbrMaterial(envelope(gltf));assert.equal(pbr.base.id,textureId);assert.equal(pbr.normal.id,normal.toString('hex'));assert.equal(pbr.metallic,.7);assert.equal(pbr.doubleSided,true);
 assert.deepEqual(alphaPolicy(pbr),{mode:6,cutoff:.4});assert.deepEqual(pbrUV(.5,.75,pbr.base),[1.1,.95]);assert.equal(textureHasBlend(6),false);assert.equal(textureHasBlend(7),true);
 assert.throws(()=>decodePbrMaterial(envelope({...gltf,images:[{uri:'https://example.invalid/texture'}]})),/UUID/);
 const scene=new ObjectStore(),sample=store.items.get(10);
 const idHex=id.toString('hex'),otherHex=other.toString('hex');
 scene.items.set(10,{...sample,faces:[{...sample.faces[0],materialId:idHex}],renderMaterials:{0:otherHex}});
 const pending=[],initial=buildTexturedObjects(scene,256,256,{meshes:new Map([['abc',decoded]]),request:(...args)=>pending.push(args)});
 assert(pending.some(r=>r[0]==='pbr'&&r[1]===otherHex));assert(!pending.some(r=>r[0]==='legacy'));assert.equal(initial.pbrMaterialReady,0);
 const ready=buildTexturedObjects(scene,256,256,{meshes:new Map([['abc',decoded]]),pbr:new Map([[otherHex,pbr]])});
 assert.equal(ready.pbrMaterialReady,1);assert.equal(ready.batches[0].textureId,textureId);assert.equal(ready.batches[0].alphaMode,6);assert.equal(ready.batches[0].alphaCutoff,.4);assert(Math.abs(ready.batches[0].vertices[6]-.3)<1e-6);
 scene.items.get(10).renderMaterials={};
 const classic=buildTexturedObjects(scene,256,256,{meshes:new Map([['abc',decoded]]),legacy:new Map([[idHex,legacy]])});
 assert.equal(classic.legacyMaterialReady,1);assert.equal(classic.batches[0].alphaMode,3);
 console.log('Legacy RenderMaterials and glTF envelope: bounded decoding, UUID matching, transforms, alpha policy and face routing passed');
}


{
 const {mapSlots,materialUniform,LIT_STRIDE}=await import('../web/lit-materials.mjs');
 const normal='aa'.repeat(16),orm='bb'.repeat(16),emit='cc'.repeat(16),id='dd'.repeat(16),baseTexture='ee'.repeat(16);
 const map={id:normal,offset:[.1,.2],scale:[2,3],rotation:.5};
 const m={kind:'pbr',mode:'OPAQUE',cutoff:.5,baseColor:[.6,.4,.2,1],base:{id:baseTexture,offset:[0,0],scale:[1,1],rotation:0},normal:map,metallicRoughness:{...map,id:orm},occlusion:{...map,id:orm},emissive:{...map,id:emit},metallic:.7,roughness:.4,normalScale:.8,emissiveFactor:[.1,.2,.3],occlusionStrength:.5,doubleSided:true};
 assert.deepEqual(mapSlots(m).map(x=>x.key),['data:'+normal,'data:'+orm,'data:'+orm,emit]);
 const u=materialUniform(m,{mode:5,cutoff:.5},[true,true,false,true]);assert.equal(u.length,56);assert.deepEqual([...u.slice(20,24)],[1,1,0,1]);assert.deepEqual([...u.slice(24,26)],[2,3]);
 const obj=new ObjectStore();obj.items.set(10,{...store.items.get(10),renderMaterials:{0:id}});
 const req=[],scene=buildTexturedObjects(obj,256,256,{meshes:new Map([['abc',decoded]]),pbr:new Map([[id,m]]),request:(...args)=>req.push(args)});
 const b=scene.batches[0];assert.equal(b.stride,LIT_STRIDE);assert.equal(b.vertices.length,3*LIT_STRIDE);assert.equal(b.litMaterial.material,m);
 assert(req.some(r=>r[0]==='data'&&r[1]===normal));assert(req.some(r=>r[0]==='data'&&r[1]===orm));assert(req.some(r=>r[0]==='texture'&&r[1]===emit));
 assert(Math.abs(Math.hypot(...b.vertices.slice(9,12))-1)<1e-5);assert(Math.abs(b.vertices[3]-.6)<1e-6);
 console.log('Lit face batches: linear data-map routing, per-map transforms, uniform layout and normalized world normals passed');
}


// A resident count must not serve as a lifetime request cap.
const uncapped=new AssetLoader({},()=>{},()=>{},1);uncapped.ready=true;
for(let i=1;i<=3072;i++)uncapped.textures.set(i.toString(16).padStart(32,'0'),true);
const extra=(3073).toString(16).padStart(32,'0');
uncapped.request('texture',extra,0);assert(uncapped.pending.has('texture'+extra));uncapped.stop();
const removals=[],residents=new AssetLoader({},(kind,id)=>removals.push([kind,id]),()=>{},1);
const mib=1024*1024;
residents.storeResident('mesh',ids[0],{},80*mib);
residents.desired.set('mesh'+ids[0],{kind:'mesh',id:ids[0],priority:0});
assert.throws(()=>residents.storeResident('mesh',ids[1],{},80*mib),/budget/);
assert(residents.meshes.has(ids[0]));
residents.desired.clear();residents.storeResident('mesh',ids[1],{},80*mib);
assert(!residents.meshes.has(ids[0]));assert.equal(residents.meshBytes,80*mib);
assert.deepEqual(removals,[['mesh',ids[0]]]);residents.stop();
const deferred=new AssetLoader({},()=>{},()=>{},1);deferred.ready=true;
deferred.fetch=async()=>{throw Error('Local GPU texture budget reached');};
deferred.beginFrame();deferred.request('texture',ids[0]);deferred.endFrame();
await new Promise(r=>setImmediate(r));assert.equal(deferred.failures,0);assert(deferred.localDeferred.has('texture'+ids[0]));assert(!deferred.textures.has(ids[0]));
deferred.fetch=async(kind,id)=>deferred.textures.set(id,true);
deferred.beginFrame();deferred.request('texture',ids[0]);deferred.request('texture',ids[1]);deferred.endFrame();
await new Promise(r=>setImmediate(r));assert.equal(deferred.textures.get(ids[0]),true);deferred.stop();
console.log('Assets beyond former lifetime count, resident eviction, and local budget retry when demand changes passed');


// A version bump must never silently hide the login UI.
{
 const {readFileSync}=await import('node:fs');
 const {relayCompatible}=await import('../web/live.mjs');
 const version=readFileSync(new URL('../gateway/gateway.py',import.meta.url),'utf8').match(/^VERSION='([^']+)'/m)[1];
 const config={gateway:version,publicRelay:true,rawTextures:true,insecure:false};
 assert.equal(relayCompatible(config),true);
 assert.equal(relayCompatible({...config,gateway:'unsupported'}),false);
 assert.equal(relayCompatible({...config,insecure:true}),false);
 assert.equal(relayCompatible({...config,publicRelay:false}),false);
 assert.equal(relayCompatible({...config,rawTextures:false}),false);
 assert.equal(relayCompatible({gateway:version},true),true);
 console.log('Gateway/client version handshake and HTTPS login guards passed');
}


// A dense scene can contain more than the admission window; no later scene
// update should be required simply to finish downloading its textures.
{
 const dense=new AssetLoader({},()=>{},()=>{},6,true);
 dense.ready=true;let finished=0;
 dense.fetch=async(kind,id)=>{dense.map(kind).set(id,true);finished++;};
 dense.beginFrame();
 for(let i=1;i<=2070;i++)dense.request('texture',i.toString(16).padStart(32,'0'),i);
 dense.endFrame();
 assert.equal(dense.pending.size,2048);
 await new Promise(r=>setImmediate(r));
 assert.equal(finished,2070);
 assert.equal(dense.pending.size,0);
 dense.stop();
 console.log('Dense demand beyond 2048 drains without new geometry or raised concurrency');
}

// Packed decoded RGBA is distinct from compressed assets; malformed cache records are rejected.
const {packDecoded,unpackDecoded}=await import('../web/decoded-cache.mjs');
const record=packDecoded({width:2,height:1,sourceWidth:4,sourceHeight:2,pixels:Uint8Array.of(1,2,3,0,4,5,6,255),alpha:true});
assert.deepEqual([...unpackDecoded(record).pixels],[1,2,3,0,4,5,6,255]);
assert.equal(unpackDecoded(record).sourceWidth,4);
assert.equal(unpackDecoded(record.slice(0,-1)),null);
console.log('Decoded image cache record and bounds passed');

// Shared image IDs use a single compressed transfer across RGB/data/sculpt
// roles, and the increased local job count never increases network concurrency.
{
 const {AssetLoader}=await import('../web/assets.mjs');
 const a=new AssetLoader({},()=>{},()=>[],6,true,null,{workers:4});
 let requests=0,peak=0;
 a.networkResponse=async()=>{requests++;peak=Math.max(peak,a.networkActive);await new Promise(r=>setTimeout(r,3));return new Response(Uint8Array.of(1,2,3));};
 const uuid='a'.repeat(32);
 const results=await Promise.all([a.rawAsset('texture',uuid),a.rawAsset('data',uuid),a.rawAsset('sculpt',uuid),...Array.from({length:10},(_,i)=>a.rawAsset('texture',i.toString(16).padStart(32,'b')))]);
 assert.equal(requests,11);assert.ok(peak<=6);assert.equal(a.networkActive,0);
 assert.deepEqual([...new Uint8Array(results[0])],[1,2,3]);
 let writes=0;a.disk={put(){writes++;},stop(){}};
 a.persistRaw('texture',uuid,results[0]);a.persistRaw('data',uuid,results[1]);assert.equal(writes,1);
 a.requestedSince.set('texture'+uuid,performance.now()-60000);
 assert.ok(a.score({kind:'texture',id:uuid,priority:100})<a.score({kind:'texture',id:'c'.repeat(32),priority:10}));
 a.stop();
 console.log('Shared image coalescing, six-transfer hard cap, single cache write and queue aging passed');
}


{
 const id='93'.repeat(16),region='0000040000000800',second='0000040000000900';
 const loader=new AssetLoader({},()=>{},()=>[],1);loader.ready=true;loader.schedule=()=>{};
 loader.request('mesh',id,1);loader.rememberFailure('mesh',id,404,null);
 loader.beginFrame();loader.request('mesh',id,1);loader.request('mesh',id,2,region);
 assert.equal(loader.desired.get('mesh'+id).region,region);
 assert(!loader.meshes.has(id));
 const orig=globalThis.fetch;let path;
 try{
   globalThis.fetch=async url=>{path=url;return new Response(null,{status:404});};
   await assert.rejects(loader.networkResponse('mesh',id),e=>e.status===404&&e.region===region);
   assert.equal(path,'./api/asset/mesh/'+id+'?region='+region);
 }finally{globalThis.fetch=orig;}
 loader.rememberFailure('mesh',id,404,region);
 loader.beginFrame();loader.request('mesh',id,0,region);assert.equal(loader.meshes.get(id),null);
 loader.request('mesh',id,4,second);assert(!loader.meshes.has(id));
 loader.rememberFailure('mesh',id,404,second);
 loader.beginFrame();loader.request('mesh',id,0,region);loader.request('mesh',id,1,second);assert.equal(loader.meshes.get(id),null);
 loader.stop();
 console.log('Region hints route a missing asset to an untried granted region without repeated permanent misses');
}

{
 const rejected=new AssetLoader({},()=>{},()=>{},1,false,null,{canAdmitTexture:()=>false});
 rejected.ready=true;let attempts=0;
 rejected.fetch=async(kind,id)=>{attempts++;if(kind==='mesh'){rejected.map(kind).set(id,true);return;}throw Error('Local GPU texture budget reached');};
 for(let i=0;i<24;i++){
   rejected.beginFrame();rejected.request('texture',ids[0]);if(i%2)rejected.request('mesh',ids[1]);rejected.endFrame();
   await new Promise(r=>setImmediate(r));
 }
 assert.equal(attempts,2); // one texture and one mesh; no repeat on changed visible demand.
 rejected.stop();
}
{
 const result=buildTexturedObjects(store,256,256,{meshes:new Map([['abc',decoded]]),limit:0,completeScene:true});
 assert.equal(result.meshCount,1);assert.equal(result.budgetDeferred,0);assert(result.softOverrun>0);
 const {parseAvatarName}=await import('../web/live.mjs');
 assert.deepEqual(parseAvatarName('  Jolie   Candy  '),{first:'Jolie',last:'Candy'});
 assert.throws(()=>parseAvatarName('Jolie'));
}
console.log('Alpha 18: budget failures do not churn decoded assets; minimum real LOD and full avatar name passed');
{
 const {Worker}=await import('node:worker_threads');
 const url=new URL('../web/mesh-worker.mjs',import.meta.url).href;
 const src=`const {parentPort}=require('node:worker_threads');global.self={postMessage:(m,t)=>parentPort.postMessage(m,t)};import(${JSON.stringify(url)}).then(()=>{parentPort.on('message',data=>self.onmessage({data}));parentPort.postMessage({ready:true});});`;
 const w=new Worker(src,{eval:true});
 const next=()=>new Promise((resolve,reject)=>{w.once('message',resolve);w.once('error',reject);});
 try{
  assert((await next()).ready);
  const buffer=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
  w.postMessage({id:42,raw:buffer},[buffer]);const {id,mesh,error}=await next();
  assert.equal(error,undefined);assert.equal(id,42);assert.equal(mesh.triangles,decoded.triangles);
  assert.deepEqual(mesh.faces[0].positions,decoded.faces[0].positions);assert.equal(buffer.byteLength,0);
 }finally{await w.terminate();}
 console.log('Mesh worker: real decoded vertex arrays identical using transferred buffer');
}
{
 const {packMesh,unpackMesh}=await import('../web/mesh-cache.mjs');
 const record=packMesh(decoded);assert(record instanceof ArrayBuffer);
 const restored=unpackMesh(record);assert.deepEqual(restored,decoded);
 assert.equal(unpackMesh(record.slice(0,-1)),null);
 const corrupt=record.slice(0);new DataView(corrupt).setUint32(20,0xffffffff,true);assert.equal(unpackMesh(corrupt),null);
 const loader=new AssetLoader({},()=>{},()=>{},1,true);loader.disk={get:async(kind)=>kind==='decoded-mesh-v1'?record:null,stop(){}};
 loader.rawAsset=async()=>{throw Error('Warm mesh must not download or inflate raw asset');};
 await loader.fetch('mesh','a'.repeat(32));assert.equal(loader.decodedMeshHits,1);assert.deepEqual(loader.meshes.get('a'.repeat(32)),decoded);loader.stop();
 console.log('Decoded mesh persistence: exact geometry, malformed data rejection and warm cache without network');
}

// A nearby building may deliberately omit entire wall faces in its lowest LOD.
// In complete-scene mode, a small geometry budget must not produce that hole.
{
 const walls={...decoded,triangles:2,faces:[decoded.faces[0],decoded.faces[0]],alternatives:[{...decoded,lod:'lowest_lod',faces:[decoded.faces[0],null]}]};
 const nearby=buildTexturedObjects(store,256,256,{meshes:new Map([['abc',walls]]),position:[100,100,25],limit:1,completeScene:true});
 assert.equal(nearby.meshCount,1);assert.equal(nearby.triangles,2);
 assert.equal(nearby.lodReduced,0);assert.equal(nearby.budgetDeferred,0);
 const distant=buildTexturedObjects(store,256,256,{meshes:new Map([['abc',walls]]),position:[0,0,25],limit:1,completeScene:true});
 assert.equal(distant.triangles,1);assert.equal(distant.lodReduced,1);
 console.log('Nearby mesh retains wall faces under a tiny budget; distant genuine LOD preserved');
}
{
 const a=new AssetLoader({},()=>{},()=>{},10,true,null,{workers:4});
 a.networkResponse=async()=>{throw Object.assign(Error('busy'),{busy:true});};
 await assert.rejects(a.rawAsset('mesh','1'.repeat(32)));assert.equal(a.concurrency,7);
 assert.equal(a.networkActive,0);
 await assert.rejects(a.rawAsset('mesh','2'.repeat(32)));assert.equal(a.concurrency,7);
 a.networkBackoffUntil=0;
 a.networkResponse=async()=>new Response(Uint8Array.of(1));
 for(let i=0;i<24;i++)await a.rawAsset('mesh',i.toString(16).padStart(32,'0'));
 assert.equal(a.concurrency,8);assert.equal(a.maxConcurrency,10);a.stop();
 console.log('HTTP concurrency backs off on relay pressure and gradually recovers');
}

// Real NoGeometry slots survive decoding, transfer to scene worker and rendering.
// Alpha 20 dereferenced f.normals outside the null guard and dropped this mesh.
{
 const {deliverGeometry}=await import('../web/live.mjs');
 const {SceneEngine}=await import('../web/scene-engine.mjs');
 const data={Position:u16(0,0,0,65535,0,0,0,65535,0),TexCoord0:u16(0,0,65535,0,0,65535),TriangleList:u16(0,1,2),PositionDomain:{Min:[-.5,-.5,-.5],Max:[.5,.5,.5]}};
 const p=deflateSync(llsd([{NoGeometry:true},data]));
 const m=await decodeMesh(cat(bytes('<?llsd/binary?>\n'),llsd({high_lod:{offset:0,size:p.length},low_lod:{offset:p.length,size:p.length}}),p,p));
 assert.equal(m.faces[0],null);assert.equal(m.alternatives[0].faces[0],null);
 const id='a'.repeat(32), engine=new SceneEngine(),o={...store.items.get(10),meshId:id};
 engine.objects.items.set(o.id,o);
 let scene=engine.build({width:256,height:256,position:o.pos,bounds:false});
 assert.equal(scene.result.meshWaiting,1);assert.deepEqual(scene.result.missingMeshIds,[[id,1]]);
 deliverGeometry({postMessage(msg,transfer){const delivered=structuredClone(msg,{transfer});engine.mesh(delivered.id,delivered.mesh);}},'mesh',id,m);
 assert.equal(m.faces[1].positions.byteLength,0);
 scene=engine.build({width:256,height:256,position:o.pos,bounds:false});
 assert.equal(scene.result.meshWaiting,0);assert.equal(scene.result.meshCount,1);assert.equal(scene.result.triangles,1);
 assert.equal(scene.result.batches[0].id,faces[1].id);
 console.log('NoGeometry material slot: decoded LLSD, transferred real arrays and rendered correct face');
}
{
 const id='a'.repeat(32);const a=new AssetLoader({},()=>{},()=>{},1);a.ready=true;a.schedule=()=>{};
 a.request('mesh',id,0);a.pending.clear();a.queue.clear();
 const resident={};a.storeResident('mesh',id,resident,64);
 const first=a.reconcileGeometry([[id,3]]);assert.equal(first.residentMissing,3);assert.equal(first.repaired,0);
 const second=a.reconcileGeometry([[id,3]]);assert.equal(second.repaired,3);assert.equal(a.meshBytes,0);assert(a.pending.has('mesh'+id));
 a.pending.clear();a.queue.clear();a.storeResident('mesh',id,{},64);
 a.reconcileGeometry([[id,3]]);assert.equal(a.reconcileGeometry([[id,3]]).repaired,0);
 a.stop();console.log('Absent resident mesh reconciled once; no repair storm');
}
{
 const small={...decoded.faces[0],positions:Float32Array.from(decoded.faces[0].positions,v=>v*.1)};
 const high={...decoded,triangles:2,faces:[{...decoded.faces[0],indices:new Uint16Array([0,1,2,0,1,2])}]};
 const mesh={...high,alternatives:[{...decoded,lod:'lowest_lod',faces:[small]}]};
 const result=buildTexturedObjects(store,256,256,{meshes:new Map([['abc',mesh]]),position:[100,100,25],limit:0,completeScene:true});
 assert.equal(result.protectedSurfaceLod,1);assert.equal(result.lodReduced,0);
 console.log('Same-slot collapsed near surface protected from lowest LOD');
}

// Camera direction is a useful download hint, but must not change the mesh
// selected for two stationary objects when only the direction changes.
{
 const s=new ObjectStore(),id='a'.repeat(32);
 const low={...decoded,lod:'lowest_lod'};
 const face=decoded.faces[0];
 const highFace={...face,positions:new Float32Array([-.5,-.5,-.5,.5,-.5,-.5,-.5,.5,-.5,0,0,-.5]),uv:new Float32Array([0,0,1,0,0,1,.5,.5]),normals:new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1]),indices:new Uint16Array([0,1,3,0,3,2])};
 const mesh={...decoded,lod:'high_lod',triangles:2,faces:[highFace],alternatives:[low]};
 const o=store.items.get(10);
 s.items.set(10,{...o,meshId:id,pos:[108,100,25]});
 s.items.set(11,{...o,id:11,meshId:id,pos:[92,100,25],faces:[{...o.faces[0],id:'b'.repeat(32)}]});
 const eye=[100,100,25],opts={meshes:new Map([[id,mesh]]),position:eye,limit:6,completeScene:true};
 const scene=at=>buildTexturedObjects(s,256,256,{...opts,view:{eye,at,far:64}});
 const right=scene([1,0,0]),left=scene([-1,0,0]);
 assert.equal(right.meshCount,2);assert.equal(right.lodReduced,1);
 const sizes=x=>Object.fromEntries(x.batches.map(b=>[b.id,b.vertices.length]));
 assert.deepEqual(sizes(right),sizes(left));
 console.log('Rotating camera at fixed eye no longer swaps LOD budget between stationary meshes');
}
{
 const {stableLodRank,collectAssetDemand}=await import('../web/objects.mjs');
 assert.equal(stableLodRank(.14),0);
 assert.equal(stableLodRank(.125,0),0);
 assert.equal(stableLodRank(.1,0),1);
 assert.equal(stableLodRank(.14,1),1);
 assert.equal(stableLodRank(.16,1),0);
 const s=new ObjectStore(),id='a'.repeat(32),missingTexture='b'.repeat(32);
 const o=store.items.get(10);
 s.items.set(10,{...o,meshId:id,pos:[120,100,25],faces:[o.faces[0],{...o.faces[0],id:missingTexture}]});
 const view={eye:[100,100,25],anchor:[100,100,25],at:[1,0,0],far:64};
 const before=collectAssetDemand(s,{view});
 assert(before.some(x=>x.kind==='mesh'));assert(!before.some(x=>x.kind==='texture'));
 const after=collectAssetDemand(s,{view,meshes:new Map([[id,{...decoded,faces:[decoded.faces[0],null]}]])});
 assert(after.some(x=>x.kind==='texture'&&x.id===o.faces[0].id));assert(!after.some(x=>x.id===missingTexture));
 const {textureUpgradeEdge}=await import('../web/decoded-cache.mjs');
 assert.equal(textureUpgradeEdge(80,{w:512,h:512},128),null);
 assert.equal(textureUpgradeEdge(10,{w:512,h:512},128),512);
 console.log('LOD boundary hysteresis, valid mesh face demand and no-op texture upgrades passed');
}
