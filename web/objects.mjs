import {sculptMesh} from './sculpt.mjs';
// LLUDP layout reference: public Aurora crates/aurora-net/src/objects.rs and
// message_template.msg; independent JS implementation for Eclipse.
// Geometry below is deliberately limited to basic prims. Mesh/sculpt assets
// are represented by optional bounds, never claimed to be decoded meshes.
class Reader {
  constructor(bytes){this.b=bytes;this.v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);this.i=0;}
  take(n){if(n<0||this.i+n>this.b.length)throw Error('Truncated object packet');const a=this.b.subarray(this.i,this.i+n);this.i+=n;return a;}
  u8(){return this.take(1)[0];} u16(){const i=this.i;this.take(2);return this.v.getUint16(i,true);}
  u32(){const i=this.i;this.take(4);return this.v.getUint32(i,true);}
  f(){const i=this.i;this.take(4);return this.v.getFloat32(i,true);}
  vec(){return [this.f(),this.f(),this.f()];}
  bin(n){return this.take(n===1?this.u8():n===2?this.u16():this.u32());}
  str(){const end=this.b.indexOf(0,this.i);if(end<0)throw Error('Missing string terminator');this.take(end-this.i+1);}
}
function quat(v){return normalize([...v,Math.sqrt(Math.max(0,1-v.reduce((s,n)=>s+n*n,0)))]);}
function normalize(q){const l=Math.hypot(...q);return l>0&&Number.isFinite(l)?q.map(n=>n/l):[0,0,0,1];}
export function textureFaces(data){
 const defaults=()=>({id:'',color:[1,1,1,1],su:1,sv:1,ou:0,ov:0,rotation:0,fullbright:false});
 const faces=Array.from({length:45},defaults),r=new Reader(data);
 const field=(n,apply)=>{const def=r.take(n);faces.forEach(f=>apply(f,def));for(;;){let mask=0n,k=0,b;do{b=r.u8();mask=(mask<<7n)|BigInt(b&127);if(++k>7)throw Error('TE mask');}while(b&128);if(!mask)break;const v=r.take(n);for(let i=0;i<faces.length;i++)if(mask&(1n<<BigInt(i)))apply(faces[i],v);}};
 const float=b=>{const x=new DataView(b.buffer,b.byteOffset,b.byteLength).getFloat32(0,true);return Number.isFinite(x)?Math.max(-100,Math.min(100,x)):1;};
 const short=b=>new DataView(b.buffer,b.byteOffset,b.byteLength).getInt16(0,true);
 try{
 field(16,(f,b)=>f.id=hex(b));field(4,(f,b)=>f.color=Array.from(b,v=>(255-v)/255));
 field(4,(f,b)=>f.su=float(b));field(4,(f,b)=>f.sv=float(b));
 field(2,(f,b)=>f.ou=short(b)/32767);field(2,(f,b)=>f.ov=short(b)/32767);field(2,(f,b)=>f.rotation=short(b)/32768*Math.PI*2);field(1,(f,b)=>f.fullbright=!!(b[0]&32));
 }catch{/* preserve fields present in shorter legacy entries */}
 return faces;
}
const bytesEqual=(a,b)=>a===b||!!a&&!!b&&a.length===b.length&&a.every((v,i)=>v===b[i]);
function color(data){try{const r=new Reader(data);r.take(16);let b;while((b=r.u8())!==0){while(b&128)b=r.u8();r.take(16);}return Array.from(r.take(4),v=>(255-v)/255);}catch{return [.8,.8,.8,1];}}
function extra(data){
 if(!data.length)return {sculpt:false,meshId:null,sculptId:null,sculptType:0};
 try{const r=new Reader(data);let sculpt=false,meshId=null,sculptId=null,sculptType=0;
 for(let n=r.u8();n;n--){const k=r.u16(),b=r.bin(4);if((k===0x30||k===0x60)&&b.length>=17){sculpt=true;sculptType=b[16];if((sculptType&7)===5)meshId=hex(b.subarray(0,16));else if((sculptType&7)>=1&&(sculptType&7)<=4)sculptId=hex(b.subarray(0,16));}}
 return {sculpt,meshId,sculptId,sculptType};
 }catch{return {sculpt:true,meshId:null,sculptId:null,sculptType:0};}
}
function shape(r,compressed){const path=r.u8(),profile=compressed?null:r.u8(),begin=r.u16(),end=r.u16(),args=Array.from(r.take(11)),p=compressed?r.u8():profile;return {path,profile:p,begin,end,args,profileBegin:r.u16(),profileEnd:r.u16(),hollow:r.u16()};}
const hex=bytes=>Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
function full(r){const id=r.u32(),state=r.u8(),uuid=hex(r.take(16));r.take(4);const pcode=r.u8();r.take(2);const scale=r.vec(),motion=new Reader(r.bin(1));let pos,rot;const size=motion.b.length;
  if([60,76,124,140].includes(size)){if(size===76||size===140)motion.take(16);pos=motion.vec();motion.take(24);rot=quat(motion.vec());}
  const parent=r.u32();r.u32();const form=shape(r,false),te=r.bin(2);r.bin(1);r.bin(2);r.bin(2);r.bin(1);r.take(4);r.bin(1);r.bin(1);const params=extra(r.bin(1));r.take(32+4+1+4+1+12+12);
  return {id,uuid,state,pcode,scale,pos,rot,parent,form,rgba:color(te),faces:textureFaces(te),te,...params};
}
function compressed(data){const r=new Reader(data),uuid=hex(r.take(16));const id=r.u32(),pcode=r.u8(),state=r.u8();r.take(6);const scale=r.vec(),pos=r.vec(),rot=quat(r.vec()),flags=r.u32();r.take(16);
  if(flags&128)r.take(12);const parent=flags&32?r.u32():0;
  if(flags&2)r.take(1);else if(flags&1){r.u32();r.bin(4);}
  if(flags&4){r.str();r.take(4);}if(flags&512)r.str();if(flags&8)r.take(86);
  const start=r.i;for(let n=r.u8();n;n--){r.u16();r.bin(4);}const params=extra(data.subarray(start,r.i));
  if(flags&16)r.take(25);if(flags&256)r.str();const form=shape(r,true),te=r.bin(4);
  return {id,uuid,state,pcode,scale,pos,rot,parent,form,rgba:color(te),faces:textureFaces(te),te,...params};
}
function terse(data){const r=new Reader(data),id=r.u32();r.u8();if(r.u8())r.take(16);const pos=r.vec();r.take(12);const rot=normalize(Array.from({length:4},()=>r.u16()/65535*2-1));return {id,pos,rot};}
const sameObject=(a,b)=>a&&a.uuid===b.uuid&&a.state===b.state&&a.pcode===b.pcode&&a.parent===b.parent&&a.sculpt===b.sculpt&&a.meshId===b.meshId&&a.sculptId===b.sculptId&&a.sculptType===b.sculptType&&a.scale.every((v,i)=>v===b.scale[i])&&a.pos.every((v,i)=>Math.abs(v-b.pos[i])<.001)&&a.rot.every((v,i)=>Math.abs(v-b.rot[i])<.0001)&&JSON.stringify(a.form)===JSON.stringify(b.form)&&bytesEqual(a.te,b.te);
const valid=v=>v?.every(n=>Number.isFinite(n)&&Math.abs(n)<100000);
export class ObjectStore {
  constructor(){this.items=new Map();this.errors=0;this.limit=15000;}
  apply(msg,bytes){const r=new Reader(bytes);let changed=false;try{
    if(msg===16){for(let n=r.u8();n;n--){const id=r.u32();this.items.delete(id);for(const [k,o] of this.items)if(o.parent===id)this.items.delete(k);changed=true;}return changed;}
    r.take(10);for(let n=r.u8();n;n--){let o;
      if(msg===12)o=full(r);
      else if(msg===13){r.u32();const blob=r.bin(2);try{o=compressed(blob);}catch{this.errors++;continue;}}
      else if(msg===15){const blob=r.bin(1),te=r.bin(2);try{o=terse(blob);}catch{this.errors++;continue;}const old=this.items.get(o.id);if(old&&valid(o.pos)){const moved=o.pos.some((v,i)=>Math.abs(v-old.pos[i])>.001)||o.rot.some((v,i)=>Math.abs(v-old.rot[i])>.0001);Object.assign(old,o);if(te.length>4&&!bytesEqual(old.te,te.subarray(4))){old.te=te.subarray(4);old.rgba=color(old.te);old.faces=textureFaces(old.te);changed=true;}if(moved)changed=true;}continue;}
      else break;
      if(o&&valid(o.pos)&&valid(o.scale)&&o.scale.every(v=>v>0)&&o.id&&(this.items.has(o.id)||this.items.size<this.limit)){if(!sameObject(this.items.get(o.id),o)){this.items.set(o.id,o);changed=true;}}
    }
  }catch{this.errors++;}return changed;}
}
const qmul=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
const rotate=(q,v)=>{const [x,y,z,w]=q,[a,b,c]=v,tx=2*(y*c-z*b),ty=2*(z*a-x*c),tz=2*(x*b-y*a);return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx];};
const add=(a,b)=>a.map((v,i)=>v+b[i]);
function world(o,items,depth=0){if(depth>12)return null;if(!o.parent)return {pos:o.pos,rot:o.rot};const p=items.get(o.parent);if(!p||p.pcode!==9)return null;const t=world(p,items,depth+1);return t?{pos:add(t.pos,rotate(t.rot,o.pos)),rot:qmul(t.rot,o.rot)}:null;}
function prism(n){const points=Array.from({length:n},(_,i)=>{const a=2*Math.PI*i/n+(n===4?Math.PI/4:0),r=n===4?Math.SQRT1_2:.5;return [r*Math.cos(a),r*Math.sin(a)];});const out=[];for(let i=0;i<n;i++){const a=points[i],b=points[(i+1)%n],l=[...a,-.5],m=[...b,-.5],u=[...a,.5],v=[...b,.5];out.push(l,m,v,l,v,u,[0,0,-.5],m,l,[0,0,.5],u,v);}return out;}
function sphere(){const out=[],p=(i,j)=>{const a=Math.PI*i/10,b=2*Math.PI*j/16;return [.5*Math.sin(a)*Math.cos(b),.5*Math.sin(a)*Math.sin(b),.5*Math.cos(a)];};for(let i=0;i<10;i++)for(let j=0;j<16;j++)out.push(p(i,j),p(i+1,j),p(i+1,j+1),p(i,j),p(i+1,j+1),p(i,j+1));return out;}
const box=prism(4),cyl=prism(16),tri=prism(3),ball=sphere();
const linearCache=new Map();
function linearGeometry(s){
 const key=JSON.stringify(s);if(linearCache.has(key))return linearCache.get(key);
 if(s.profileBegin||s.profileEnd||s.hollow)return null;
 const profile=s.profile&15,n=profile===1?4:profile===0?16:[2,3,4].includes(profile)?3:0;if(!n)return null;
 const scalar=x=>(x>127?x-256:x)*.01,[sx,sy,ex,ey,tw,tw0]=s.args;
 const start=s.begin/50000,end=1-s.end/50000;if(end<=start)return null;
 const angle0=scalar(tw0)*Math.PI,angle1=scalar(tw)*Math.PI,steps=Math.min(8,Math.max(1,Math.ceil(Math.abs(angle1-angle0)*2)));
 const scale=(packed,t)=>{const a=(200-packed)*.01;return a<1?1+(a-1)*t:2-a+(a-1)*t;};
 const ring=(t,i)=>{const a=2*Math.PI*i/n+(n===4?Math.PI/4:0),r=n===4?Math.SQRT1_2:.5,x=r*Math.cos(a)*scale(sx,t),y=r*Math.sin(a)*scale(sy,t),rot=angle0+(angle1-angle0)*t;return [x*Math.cos(rot)-y*Math.sin(rot)+scalar(ex)*t,x*Math.sin(rot)+y*Math.cos(rot)+scalar(ey)*t,t-.5];};
 const center=t=>[scalar(ex)*t,scalar(ey)*t,t-.5],g=[],faces=[];
 const triangle=(a,b,c,face)=>{g.push(a,b,c);faces.push(face);};
 for(let i=0;i<n;i++){
   for(let j=0;j<steps;j++){const t=start+(end-start)*j/steps,u=start+(end-start)*(j+1)/steps,a=ring(t,i),b=ring(t,i+1),c=ring(u,i),d=ring(u,i+1),f=n===16?1:i+1;triangle(a,b,d,f);triangle(a,d,c,f);}
   triangle(center(start),ring(start,i+1),ring(start,i),n===16?2:n+1);
   triangle(center(end),ring(end,i),ring(end,i+1),0);
 }
 g.faceIndices=faces;if(linearCache.size>=512)linearCache.delete(linearCache.keys().next().value);linearCache.set(key,g);return g;
}
function geometry(o){const s=o.form;if(o.sculpt||!s)return null;
 const profile=s.profile&15;
 if(!s.begin&&!s.end&&!s.profileBegin&&!s.profileEnd&&!s.hollow&&!s.args.slice(2).some(Boolean)){
   if(s.path===16&&s.args[0]===100&&s.args[1]===100)return profile===1?box:profile===0?cyl:profile===3?tri:null;
   if(s.path===32&&profile===5)return ball;
 }
 if((s.path&240)===16)return linearGeometry(s);
 return null;
}
export function mapEntities(store){const out=[];for(const o of store.items.values()){if(o.pcode!==9&&o.pcode!==47||o.state&&o.pcode===9)continue;const t=world(o,store.items);if(t)out.push({id:o.id,uuid:o.uuid,pos:t.pos,pcode:o.pcode,sculpt:o.sculpt});}return out;}
export function buildObjects(store,width,height,{bounds=true,markers=true,agent=null,limit=180000}={}){
 const out=[];let rendered=0,proxies=0,avatars=0,skipped=0;
 for(const o of store.items.values()){
   const isAvatar=o.pcode===47;if(isAvatar){avatars++;if(!markers)continue;}else if(o.pcode!==9||o.state||o.rgba[3]<.05){skipped++;continue;}
   const t=world(o,store.items);if(!t){skipped++;continue;}
   let g=isAvatar?ball:geometry(o),c=isAvatar?(o.uuid===agent?[.91,.73,.38,1]:[.27,.8,.69,1]):o.rgba;if(!g){if(!bounds){skipped++;continue;}g=box;c=[.47,.53,.6,1];proxies++;}
   if(out.length/18+g.length/3>limit){skipped++;continue;}
   const verts=g.map(v=>{const p=add(t.pos,rotate(t.rot,v.map((n,i)=>n*(isAvatar?[.55,.55,1.75][i]:o.scale[i]))));return [p[0]-(width-1)/2,p[2],(height-1)/2-p[1]];});
   for(let i=0;i<verts.length;i+=3){const [a,b,d]=verts.slice(i,i+3),u=b.map((v,k)=>v-a[k]),v=d.map((n,k)=>n-a[k]),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],l=Math.hypot(...n)||1,shade=.52+.48*Math.abs((n[0]*.37+n[1]*.83+n[2]*.41)/l);for(const p of [a,b,d])out.push(...p,...c.slice(0,3).map(x=>x*shade));}
   rendered++;
 }
 return {vertices:new Float32Array(out),rendered,proxies,avatars,skipped,errors:store.errors};
}

// Render batches grouped by actual face texture; mesh LODs are decoded by
// assets.mjs. Unsupported parametric shapes keep the explicit bounds option.
export function buildTexturedObjects(store,width,height,{bounds=true,markers=true,agent=null,meshes=new Map(),request=()=>{},position=null,view=null,sculpts=new Map(),sculptGeometry=new Map(),limit=240000}={}){
 const groups=new Map(),alphaGroups=new Set();let rendered=0,proxies=0,avatars=0,skipped=0,meshCount=0,triangles=0,primCount=0,culled=0,meshWaiting=0,meshUnavailable=0,sculptBounds=0,shapeBounds=0,sculptCount=0;
 const order=[];
 for(const o of store.items.values()){
   const t=world(o,store.items);if(!t)continue;
   const eye=view?.eye??position,dx=eye?t.pos[0]-eye[0]:0,dy=eye?t.pos[1]-eye[1]:0,dz=eye?t.pos[2]-eye[2]:0;
   const distance=Math.hypot(dx,dy,dz),radius=Math.hypot(...o.scale)*.5;
   if(view&&o.pcode!==47){
     const anchor=view.anchor??view.eye,anchorDistance=Math.hypot(t.pos[0]-anchor[0],t.pos[1]-anchor[1],t.pos[2]-anchor[2]);
     if(Math.min(distance,anchorDistance)-radius>view.far){culled++;continue;}
   }
   const dot=view&&distance>0?(dx*view.at[0]+dy*view.at[1]+dz*view.at[2])/distance:1;
   // Large nearby objects and objects in front of the camera receive assets
   // first. Behind-camera objects still render and can be prefetched later.
   const priority=Math.max(0,distance-radius)+(dot<-.2?view.far:dot<.4?view.far*.35:0);
   order.push({o,t,distance,priority});
 }
 if(position||view)order.sort((a,b)=>a.priority-b.priority);
 const white={id:'',color:[1,1,1,1],su:1,sv:1,ou:0,ov:0,rotation:0,fullbright:false};
 for(const {o,t,priority,distance} of order){
  const av=o.pcode===47;if(av){avatars++;if(!markers)continue;}else if(o.pcode!==9||o.state){skipped++;continue;}
  let loaded=o.meshId?meshes.get(o.meshId):null;
  if(o.sculptId){
   const image=sculpts.get(o.sculptId);
   if(!sculpts.has(o.sculptId))request('sculpt',o.sculptId,priority-10);
   if(image){
    const angular=Math.max(...o.scale)/Math.max(1,distance),detail=angular>.5?32:angular>.15?16:8,key=o.sculptId+':'+o.sculptType+':'+detail;
    if(!sculptGeometry.has(key)){try{if(sculptGeometry.size>=1024)sculptGeometry.delete(sculptGeometry.keys().next().value);sculptGeometry.set(key,sculptMesh(image,o.sculptType,detail));}catch{sculptGeometry.set(key,null);}}
    loaded=sculptGeometry.get(key);
   }
   for(const id of new Set((o.faces??[]).filter(f=>f.color[3]>=.02).map(f=>f.id)))if(id&&id!=='5748deccf629461c9a36a35a221fe21f'&&id!=='8dcd4a482d3749099f78f7a9eb4ef903')request('texture',id,priority+2);
  }
  if(o.meshId&&!meshes.has(o.meshId)){request('mesh',o.meshId,priority-5);for(const id of new Set((o.faces??[]).filter(f=>f.color[3]>=.02).map(f=>f.id)))if(id&&id!=='5748deccf629461c9a36a35a221fe21f'&&id!=='8dcd4a482d3749099f78f7a9eb4ef903')request('texture',id,priority+2);}
  let geom=av?ball:geometry(o),proxy=false;
  if(!loaded&&!geom){if(o.meshId){if(meshes.has(o.meshId))meshUnavailable++;else meshWaiting++;}else if(o.sculpt)sculptBounds++;else shapeBounds++;if(!bounds){skipped++;continue;}if(o.faces?.length&&o.faces.every(f=>f.color[3]<.02||f.id==='8dcd4a482d3749099f78f7a9eb4ef903')){skipped++;continue;}geom=box;proxy=true;}
  const pieces=[];
  if(loaded){for(let i=0;i<loaded.faces.length;i++){const face=loaded.faces[i];if(face)pieces.push({face:i,mesh:face});}}
  else if(geom){
   // Default box/cylinder cap-and-side numbering, approximated projected UVs.
   const n=geom===box?4:geom===cyl?16:geom===tri?3:0;
   for(let i=0;i<geom.length;i+=3){let face=0;
     if(geom.faceIndices)face=geom.faceIndices[i/3];else if(n){const k=Math.floor(i/12),part=i%12;face=part===6?(geom===cyl?2:n+1):part===9?0:geom===cyl?1:k+1;}
     pieces.push({face,verts:geom.slice(i,i+3)});
   }
  }
  const getWorld=v=>{const p=add(t.pos,rotate(t.rot,v.map((n,i)=>n*(av?[.55,.55,1.75][i]:o.scale[i]))));return [p[0]-(width-1)/2,p[2],(height-1)/2-p[1]];};
  let drawn=false;
  for(const piece of pieces){
   const f=av||proxy?{...white,color:av?(o.uuid===agent?[.91,.73,.38,1]:[.27,.8,.69,1]):[.47,.53,.6,o.rgba?.[3]??1]}:(o.faces?.[piece.face]??{...white,color:o.rgba??white.color});
   if(f.color[3]<.02||f.id==='8dcd4a482d3749099f78f7a9eb4ef903')continue;
   const texture=f.id==='5748deccf629461c9a36a35a221fe21f'||/^0+$/.test(f.id)?'':f.id;
   if(texture)request('texture',texture,priority);
   const id=texture||'';if(f.color[3]<.995)alphaGroups.add(id);const indices=piece.mesh?.indices,positions=piece.mesh?.positions,uv=piece.mesh?.uv,verts=piece.verts;
   const n=indices?.length??3;
   if(triangles+n/3>limit){skipped++;break;}
   let arr=groups.get(id);if(!arr){if(groups.size>=768){skipped++;continue;}arr=[];groups.set(id,arr);}
   for(let j=0;j<n;j+=3){
    const ids=indices?Array.from(indices.subarray(j,j+3)):[0,1,2],local=positions?ids.map(k=>Array.from(positions.subarray(k*3,k*3+3))):verts;
    const points=local.map(getWorld);
    const [a,b,c]=points,u=b.map((x,k)=>x-a[k]),v=c.map((x,k)=>x-a[k]),normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],l=Math.hypot(...normal)||1;
    const shade=f.fullbright?1:.64+.36*Math.abs((normal[0]*.37+normal[1]*.83+normal[2]*.41)/l);
    const lu=local[1].map((x,k)=>x-local[0][k]),lv=local[2].map((x,k)=>x-local[0][k]),ln=[lu[1]*lv[2]-lu[2]*lv[1],lu[2]*lv[0]-lu[0]*lv[2],lu[0]*lv[1]-lu[1]*lv[0]];
    const axis=ln.map(Math.abs).indexOf(Math.max(...ln.map(Math.abs)));
    for(let k=0;k<3;k++){
      const p=local[k];const tex=uv?[uv[ids[k]*2],uv[ids[k]*2+1]]:axis===2?[p[0]+.5,p[1]+.5]:axis===0?[p[1]+.5,p[2]+.5]:[p[0]+.5,p[2]+.5];
      const x=tex[0]-.5,y=tex[1]-.5,co=Math.cos(f.rotation),si=Math.sin(f.rotation);
      arr.push(...points[k],...f.color.slice(0,3).map(x=>x*shade),f.color[3],(x*co+y*si)*f.su+.5+f.ou,1-((-x*si+y*co)*f.sv+.5+f.ov));
    }
    triangles++;drawn=true;
   }
  }
  if(drawn){rendered++;if(proxy)proxies++;else if(loaded){if(loaded.sculpt)sculptCount++;else meshCount++;}else if(!av)primCount++;}
 }
 return {batches:[...groups].map(([id,a])=>({id,vertices:new Float32Array(a),hasAlpha:alphaGroups.has(id)})),rendered,proxies,avatars,skipped,meshCount,primCount,triangles,culled,meshWaiting,meshUnavailable,sculptBounds,shapeBounds,sculptCount,errors:store.errors};
}


