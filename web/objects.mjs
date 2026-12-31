import {mapSlots,LIT_STRIDE} from './lit-materials.mjs';
import {alphaPolicy,pbrUV} from './materials.mjs';
import {sculptMesh} from './sculpt.mjs';
// LLUDP layout reference: public Aurora crates/aurora-net/src/objects.rs and
// message_template.msg; independent JS implementation for Eclipse.
// Live primitive geometry, mesh LODs, sculpt maps and optional diagnostic bounds.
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
 const defaults=()=>({id:'',color:[1,1,1,1],su:1,sv:1,ou:0,ov:0,rotation:0,fullbright:false,bump:0,shiny:0,texgen:0,media:false,glow:0,materialId:null});
 const faces=Array.from({length:45},defaults),r=new Reader(data);
 const field=(n,apply)=>{const def=r.take(n);faces.forEach(f=>apply(f,def));for(;;){let mask=0n,k=0,b;do{b=r.u8();mask=(mask<<7n)|BigInt(b&127);if(++k>7)throw Error('TE mask');}while(b&128);if(!mask)break;const v=r.take(n);for(let i=0;i<faces.length;i++)if(mask&(1n<<BigInt(i)))apply(faces[i],v);}};
 const float=b=>{const x=new DataView(b.buffer,b.byteOffset,b.byteLength).getFloat32(0,true);return Number.isFinite(x)?Math.max(-100,Math.min(100,x)):1;};
 const short=b=>new DataView(b.buffer,b.byteOffset,b.byteLength).getInt16(0,true);
 try{
 field(16,(f,b)=>f.id=hex(b));field(4,(f,b)=>f.color=Array.from(b,v=>(255-v)/255));
 field(4,(f,b)=>f.su=float(b));field(4,(f,b)=>f.sv=float(b));
 field(2,(f,b)=>f.ou=short(b)/32767);field(2,(f,b)=>f.ov=short(b)/32767);field(2,(f,b)=>f.rotation=short(b)/32768*Math.PI*2);field(1,(f,b)=>{f.fullbright=!!(b[0]&32);f.bump=b[0]&31;f.shiny=b[0]>>6;});
 field(1,(f,b)=>{f.media=!!(b[0]&1);f.texgen=b[0]&6;});
 field(1,(f,b)=>f.glow=b[0]/255);
 field(16,(f,b)=>f.materialId=b.some(Boolean)?hex(b):null);
 }catch{/* preserve fields present in shorter legacy entries */}
 return faces;
}
const bytesEqual=(a,b)=>a===b||!!a&&!!b&&a.length===b.length&&a.every((v,i)=>v===b[i]);
function color(data){try{const r=new Reader(data);r.take(16);let b;while((b=r.u8())!==0){while(b&128)b=r.u8();r.take(16);}return Array.from(r.take(4),v=>(255-v)/255);}catch{return [.8,.8,.8,1];}}
export function decodeExtraParams(data){
 if(!data.length)return {sculpt:false,meshId:null,sculptId:null,sculptType:0,renderMaterials:{}};
 try{const r=new Reader(data);let sculpt=false,meshId=null,sculptId=null,sculptType=0,renderMaterials={};
 for(let n=r.u8();n;n--){const k=r.u16(),b=r.bin(4);if((k===0x30||k===0x60)&&b.length>=17){sculpt=true;sculptType=b[16];if((sculptType&7)===5)meshId=hex(b.subarray(0,16));else if((sculptType&7)<=4)sculptId=hex(b.subarray(0,16));}else if(k===0x80&&b.length>=1&&b.length===1+17*b[0]){for(let i=0;i<b[0];i++){const j=1+i*17,id=b.subarray(j+1,j+17);if(b[j]<45&&id.some(Boolean))renderMaterials[b[j]]=hex(id);}}}
 return {sculpt,meshId,sculptId,sculptType,renderMaterials};
 }catch{return {sculpt:true,meshId:null,sculptId:null,sculptType:0};}
}
function shape(r,compressed){const path=r.u8(),profile=compressed?null:r.u8(),begin=r.u16(),end=r.u16(),args=Array.from(r.take(11)),p=compressed?r.u8():profile;return {path,profile:p,begin,end,args,profileBegin:r.u16(),profileEnd:r.u16(),hollow:r.u16()};}
const hex=bytes=>Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
function full(r,poseOnly=false){const id=r.u32(),state=r.u8(),uuid=hex(r.take(16));r.take(4);const pcode=r.u8();r.take(2);const scale=r.vec(),motion=new Reader(r.bin(1));let pos,rot;const size=motion.b.length;
  if([60,76,124,140].includes(size)){if(size===76||size===140)motion.take(16);pos=motion.vec();motion.take(24);rot=quat(motion.vec());}
  const parent=r.u32();r.u32();const form=shape(r,false),te=r.bin(2);r.bin(1);r.bin(2);r.bin(2);r.bin(1);r.take(4);r.bin(1);r.bin(1);const extra=r.bin(1);r.take(32+4+1+4+1+12+12);
  if(poseOnly)return {id,uuid,pcode,pos,rot,parent};
  const params=decodeExtraParams(extra);
  return {id,uuid,state,pcode,scale,pos,rot,parent,form,rgba:color(te),faces:textureFaces(te),te,...params};
}
function compressed(data){const r=new Reader(data),uuid=hex(r.take(16));const id=r.u32(),pcode=r.u8(),state=r.u8();r.take(6);const scale=r.vec(),pos=r.vec(),rot=quat(r.vec()),flags=r.u32();r.take(16);
  if(flags&128)r.take(12);const parent=flags&32?r.u32():0;
  if(flags&2)r.take(1);else if(flags&1){r.u32();r.bin(4);}
  if(flags&4){r.str();r.take(4);}if(flags&512)r.str();if(flags&8)r.take(86);
  const start=r.i;for(let n=r.u8();n;n--){r.u16();r.bin(4);}const params=decodeExtraParams(data.subarray(start,r.i));
  if(flags&16)r.take(25);if(flags&256)r.str();const form=shape(r,true),te=r.bin(4);
  return {id,uuid,state,pcode,scale,pos,rot,parent,form,rgba:color(te),faces:textureFaces(te),te,...params};
}
function terse(data){const r=new Reader(data),id=r.u32();r.u8();if(r.u8())r.take(16);const pos=r.vec();r.take(12);const rot=normalize(Array.from({length:4},()=>r.u16()/65535*2-1));return {id,pos,rot};}
const sameObject=(a,b)=>a&&a.uuid===b.uuid&&a.state===b.state&&a.pcode===b.pcode&&a.parent===b.parent&&a.sculpt===b.sculpt&&a.meshId===b.meshId&&a.sculptId===b.sculptId&&a.sculptType===b.sculptType&&JSON.stringify(a.renderMaterials)===JSON.stringify(b.renderMaterials)&&a.scale.every((v,i)=>v===b.scale[i])&&a.pos.every((v,i)=>Math.abs(v-b.pos[i])<.001)&&a.rot.every((v,i)=>Math.abs(v-b.rot[i])<.0001)&&JSON.stringify(a.form)===JSON.stringify(b.form)&&bytesEqual(a.te,b.te);
const valid=v=>v?.every(n=>Number.isFinite(n)&&Math.abs(n)<100000);
// A separate lightweight path for authoritative local avatar position.
export class AgentPoseReader {
 constructor(agent){this.agent=String(agent).replaceAll('-','').toLowerCase();this.id=null;this.parent=0;this.position=null;}
 apply(msg,bytes){
  const r=new Reader(bytes);let latest=null;
  try{
   if(msg===16){for(let n=r.u8();n;n--)if(r.u32()===this.id){this.id=null;this.position=null;}return null;}
   if(msg!==12&&msg!==15)return null;
   r.take(10);
   for(let n=r.u8();n;n--){
    let o;
    if(msg===12){
     o=full(r,true);
     if(o.pcode!==47||o.uuid!==this.agent)continue;
     this.id=o.id;this.parent=o.parent;
    }else{
     const blob=r.bin(1);r.bin(2);
     if(blob.length<6||!blob[5]||new DataView(blob.buffer,blob.byteOffset,blob.byteLength).getUint32(0,true)!==this.id)continue;
     o=terse(blob);
    }
    if(!this.parent&&valid(o.pos)){this.position=o.pos;latest=o.pos;}
   }
  }catch{/* malformed updates do not replace the last valid position */}
  return latest;
 }
}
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
 const profile=s.profile&15,n=profile===1?4:profile===0?16:[2,3,4].includes(profile)?3:0;if(!n)return null;
 const scalar=x=>(x>127?x-256:x)*.01,[sx,sy,ex,ey,tw,tw0]=s.args;
 const start=s.begin/50000,end=1-s.end/50000,ps=s.profileBegin/50000,pe=1-s.profileEnd/50000,hollow=s.hollow/50000;
 if(end<=start||pe<=ps||hollow>=1)return null;
 const angle0=scalar(tw0)*Math.PI,angle1=scalar(tw)*Math.PI,steps=Math.min(8,Math.max(1,Math.ceil(Math.abs(angle1-angle0)*2)));
 const scale=(packed,t)=>{const a=(200-packed)*.01;return a<1?1+(a-1)*t:2-a+(a-1)*t;};
 const polygon=(u,count)=>{const f=u*count,i=Math.floor(f),p=f-i,a=2*Math.PI*i/count+(count===4?Math.PI/4:0),b=a+2*Math.PI/count,r=count===4?Math.SQRT1_2:.5;return [r*(Math.cos(a)*(1-p)+Math.cos(b)*p),r*(Math.sin(a)*(1-p)+Math.sin(b)*p)];};
 const hole=(s.profile>>4)&15,hn=hole===1?16:hole===2?4:hole===3?3:n;
 const ring=(t,u,inner=false)=>{const xy=polygon(u,inner?hn:n),r=inner?hollow:1,x=xy[0]*scale(sx,t)*r,y=xy[1]*scale(sy,t)*r,rot=angle0+(angle1-angle0)*t;return [x*Math.cos(rot)-y*Math.sin(rot)+scalar(ex)*t,x*Math.sin(rot)+y*Math.cos(rot)+scalar(ey)*t,t-.5];};
 const center=t=>[scalar(ex)*t,scalar(ey)*t,t-.5],g=[],faces=[];
 const triangle=(a,b,c,face)=>{g.push(a,b,c);faces.push(face);};
 const quad=(a,b,c,d,face)=>{triangle(a,b,c,face);triangle(a,c,d,face);};
 const points=[ps,pe];for(const count of new Set(hollow?[n,hn]:[n]))for(let i=1;i<count;i++){const u=i/count;if(u>ps&&u<pe)points.push(u);}
 points.sort((a,b)=>a-b);
 const unique=points.filter((u,i)=>!i||u-points[i-1]>1e-8),bottom=n===16?2:n+1,innerFace=bottom+1,cutFace=innerFace+(hollow?1:0);
 for(let i=0;i<unique.length-1;i++){
   const p=unique[i],q=unique[i+1],f=n===16?1:Math.min(n,Math.floor((p+q)*.5*n)+1);
   for(let j=0;j<steps;j++){const t=start+(end-start)*j/steps,u=start+(end-start)*(j+1)/steps;
     quad(ring(t,p),ring(t,q),ring(u,q),ring(u,p),f);
     if(hollow)quad(ring(t,q,true),ring(t,p,true),ring(u,p,true),ring(u,q,true),innerFace);
   }
   if(hollow){
     quad(ring(start,q),ring(start,p),ring(start,p,true),ring(start,q,true),bottom);
     quad(ring(end,p),ring(end,q),ring(end,q,true),ring(end,p,true),0);
   }else{
     triangle(center(start),ring(start,q),ring(start,p),bottom);
     triangle(center(end),ring(end,p),ring(end,q),0);
   }
 }
 if(ps>0||pe<1)for(let j=0;j<steps;j++){
   const t=start+(end-start)*j/steps,u=start+(end-start)*(j+1)/steps;
   const inner=(v,p)=>hollow?ring(v,p,true):center(v);
   quad(inner(t,ps),ring(t,ps),ring(u,ps),inner(u,ps),cutFace);
   quad(ring(t,pe),inner(t,pe),inner(u,pe),ring(u,pe),cutFace+1);
 }
 g.faceIndices=faces;if(linearCache.size>=512)linearCache.delete(linearCache.keys().next().value);linearCache.set(key,g);return g;
}
// Closed undeformed circular paths: profile swept around the protocol X axis.
// Parameter semantics: LLPath::genNGon / LLProfile::generate, not mesh assets.
const circularCache=new Map();
export function circularGeometry(s){
 const p=s.profile&15;
 if(s.path!==32||s.begin||s.end||s.profileBegin||s.profileEnd||s.hollow||s.args.slice(2).some(Boolean)||![0,1,2,3,4,5].includes(p))return null;
 const hx=(200-s.args[0])*.01,hy=(200-s.args[1])*.01;
 if(hx<=0||hx>1||hy<=0||hy>1||p===5&&Math.abs(hy-1)>1e-6)return null;
 const key=[p,hx,hy].join(':');if(circularCache.has(key))return circularCache.get(key);
 const count=p===5?8:p===0?12:p===1?4:3,steps=16,r=p===1?Math.SQRT1_2:.5,offset=p===1?-.375:p===5?.5:0,span=p===5?.5:1;
 const g=[],faces=[],uv=[];
 const vertex=(i,j)=>{const a=2*Math.PI*(offset+span*i/count),t=2*Math.PI*j/steps;
   const x=-r*Math.cos(a)*hx,y=.5*(1-hy)-r*Math.sin(a)*hy;
   return [x,y*Math.cos(t),y*Math.sin(t)];
 };
 const tri=(a,b,c,face,ta,tb,tc)=>{g.push(a,b,c);faces.push(face);uv.push(ta,tb,tc);};
 for(let i=0;i<count;i++)for(let j=0;j<steps;j++){
   const a=vertex(i,j),b=vertex(i+1,j),c=vertex(i+1,j+1),d=vertex(i,j+1);
   const smooth=p===0||p===5,u=smooth?i/count:0,v=smooth?(i+1)/count:1,t=j/steps,w=(j+1)/steps,face=smooth?0:i;
   tri(a,b,c,face,[u,t],[v,t],[v,w]);tri(a,c,d,face,[u,t],[v,w],[u,w]);
 }
 g.faceIndices=faces;g.uv=uv;
 if(circularCache.size>=128)circularCache.delete(circularCache.keys().next().value);circularCache.set(key,g);return g;
}
function shapeFamily(s){
 if(!s)return 'unknown';
 const path=s.path&240,p=s.profile&15;
 if(path===32)return ['torus','tube','ring','ring','ring','sphere'][p]??'circular';
 if(path===48)return 'circle2';if(path===128)return 'flexible';if(path===16)return 'linear';return 'path 0x'+path.toString(16);
}
function geometry(o){const s=o.form;if(o.sculpt||!s)return null;
 const profile=s.profile&15;
 if(!s.begin&&!s.end&&!s.profileBegin&&!s.profileEnd&&!s.hollow&&!s.args.slice(2).some(Boolean)){
   if(s.path===16&&s.args[0]===100&&s.args[1]===100)return profile===1?box:profile===0?cyl:profile===3?tri:null;

 }
 if((s.path&240)===16)return linearGeometry(s);
 if(s.path===32)return circularGeometry(s);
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
// LLFace planar texgen uses object-space position scaled in metres and the
// unscaled face normal. The returned UV has the same LL orientation as mesh
// coordinates; TextureEntry rotation/repeats/offset and image V flip follow.
export function planarUV(p,n,scale){
 const len=Math.hypot(...n)||1,[nx,ny,nz]=n.map(x=>x/len),v=p.map((x,i)=>x*scale[i]);
 const b=Math.abs(nx)>=.5?[0,nx<0?-1:1,0]:[ny>0?-1:1,0,0];
 const t=[b[1]*nz-b[2]*ny,b[2]*nx-b[0]*nz,b[0]*ny-b[1]*nx];
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 return [.5+2*dot(b,v),.5-2*dot(t,v)];
}
// Vertices are written straight into Float32 storage rather than retaining
// millions of boxed JS numbers and then converting the whole scene.
class VertexBatch {
 constructor(){this.data=new Float32Array(256);this.length=0;}
 reserve(n){const need=this.length+n;if(need<=this.data.length)return;const next=new Float32Array(Math.max(need,this.data.length*2));next.set(this.data.subarray(0,this.length));this.data=next;}
 push(a,b,c,d,e,f,g,h,i,j,k,l,m,n){let at=this.length;const v=this.data;v[at++]=a;v[at++]=b;v[at++]=c;v[at++]=d;v[at++]=e;v[at++]=f;v[at++]=g;v[at++]=h;v[at++]=i;if(j!==undefined){v[at++]=j;v[at++]=k;v[at++]=l;v[at++]=m;v[at++]=n;}this.length=at;}
 append(vertices){this.reserve(vertices.length);this.data.set(vertices,this.length);this.length+=vertices.length;}
 finish(){return this.length===this.data.length?this.data:this.data.slice(0,this.length);}
}
// Cache only baked geometry; downloadable assets and the selected LOD remain
// unchanged. This bounded LRU eliminates repeated per-triangle transforms
// when other objects arrive or an avatar moves.
export class FaceVertexCache {
 constructor(maxBytes=128*1024*1024){this.maxBytes=maxBytes;this.bytes=0;this.entries=new Map();this.hits=0;this.misses=0;}
 get(key,mesh,material,signature){const entry=this.entries.get(key);if(!entry||entry.mesh!==mesh||entry.material!==material||entry.signature!==signature){this.misses++;return null;}this.entries.delete(key);this.entries.set(key,entry);this.hits++;return entry.vertices;}
 put(key,mesh,material,signature,vertices){const old=this.entries.get(key);if(old){this.bytes-=old.vertices.byteLength;this.entries.delete(key);}if(vertices.byteLength>this.maxBytes)return;
  while(this.entries.size&&this.bytes+vertices.byteLength>this.maxBytes){const k=this.entries.keys().next().value;this.bytes-=this.entries.get(k).vertices.byteLength;this.entries.delete(k);}
  this.entries.set(key,{mesh,material,signature,vertices});this.bytes+=vertices.byteLength;}
 removeInactive(ids){for(const [key,value] of this.entries)if(!ids.has(key)){this.entries.delete(key);this.bytes-=value.vertices.byteLength;}}
}
function sceneOrder(store,{position=null,view=null}={}){
 const order=[];let culled=0;
 for(const o of store.items.values()){
   const t=world(o,store.items);if(!t)continue;
   const eye=view?.eye??position,dx=eye?t.pos[0]-eye[0]:0,dy=eye?t.pos[1]-eye[1]:0,dz=eye?t.pos[2]-eye[2]:0;
   const distance=Math.hypot(dx,dy,dz),radius=Math.hypot(...o.scale)*.5;
   const anchor=view?.anchor??view?.eye??position,anchorDistance=anchor?Math.hypot(...t.pos.map((v,i)=>v-anchor[i])):distance;
   if(view&&o.pcode!==47){
     if(Math.min(distance,anchorDistance)-radius>view.far){culled++;continue;}
   }
   const dot=view&&distance>0?(dx*view.at[0]+dy*view.at[1]+dz*view.at[2])/distance:1;
   const sizeWeight=Math.sqrt(Math.max(1,Math.min(16,Math.max(...o.scale)/2)));
   const avatarDistance=position?Math.hypot(...t.pos.map((v,i)=>v-position[i])):distance;
   const geometryPriority=Math.max(0,Math.min(anchorDistance,avatarDistance)-radius)/sizeWeight;
   const priority=Math.max(0,distance-radius)/sizeWeight+(dot<-.2?80:dot<.4?28:0);
   order.push({o,t,distance:Math.min(distance,avatarDistance),priority,geometryPriority});
 }
 return {order,culled};
}
export function collectAssetDemand(store,opts={}){
 const {order}=sceneOrder(store,opts),requests=new Map();
 for(const {o,priority} of order){
  if(o.pcode!==9||o.state)continue;
  const add=(kind,id,rank)=>{if(!/^[a-f0-9]{32}$/.test(id)||/^0+$/.test(id)||id==='5748deccf629461c9a36a35a221fe21f'||id==='8dcd4a482d3749099f78f7a9eb4ef903')return;const key=kind+id,old=requests.get(key);if(!old||rank<old.priority)requests.set(key,{kind,id,priority:rank,region:o.regionKey});};
  if(o.meshId)add('mesh',o.meshId,priority-5);
  if(o.sculptId)add('sculpt',o.sculptId,priority-10);
  const loaded=opts.meshes?.get(o.meshId),faceIndices=loaded?new Set([loaded,...(loaded.alternatives??[])].flatMap(level=>level.faces.flatMap((f,i)=>f?[i]:[]))):null;
  // Before geometry exists, the actual texture entry is the best available
  // hint. Restrict decoded mesh demands to faces that exist in real LODs.
  const surfacePriority=priority+((o.meshId&&!loaded||o.sculptId&&!opts.sculpts?.get(o.sculptId))?80:0);
  // Do not speculate on every far mesh's unused material slots before
  // receiving its actual topology. Near visible meshes may prefetch.
  const indices=faceIndices??(o.meshId&&priority>=8?[]:o.sculptId?[0]:(o.faces??[]).map((_,i)=>i));
  for(const i of indices){
   const f=o.faces?.[i],pbrId=o.renderMaterials?.[i],legacyId=f?.materialId;
   if(pbrId)add('pbr',pbrId,priority-3);else if(legacyId)add('legacy',legacyId,priority-3);
   const pm=pbrId?opts.pbr?.get(pbrId):null,lm=!pbrId&&legacyId?opts.legacy?.get(legacyId):null;
   if(pm){if(pm.mode!=='BLEND'||pm.baseColor[3]>=.02)add('texture',pm.base?.id,surfacePriority);}
   else if(f?.color?.[3]>=.02)add('texture',f.id,surfacePriority);
   if(pm||lm)for(const {key,map} of mapSlots(pm??lm))if(key)add(key.startsWith('data:')?'data':'texture',map.id,surfacePriority+4);
  }
  for(const id of Object.values(o.renderMaterials??{}))add('pbr',id,priority-3);
 }
 return [...requests.values()].sort((a,b)=>a.priority-b.priority);
}

// Preserve a large nearby surface when a supplied lower LOD has the same
// material slot but has collapsed most of that slot's actual geometry.
// Cache by decoded face identity: the triangle scan happens only once.
const surfaceAreas=new WeakMap();
function faceArea(face){
 if(!face?.indices.length)return 0;
 if(surfaceAreas.has(face))return surfaceAreas.get(face);
 const p=face.positions,idx=face.indices;let sum=0;
 for(let j=0;j<idx.length;j+=3){
   const a=idx[j]*3,b=idx[j+1]*3,c=idx[j+2]*3;
   const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2],u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
   sum+=Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)*.5;
 }
 surfaceAreas.set(face,sum);return sum;
}
export function stableLodRank(angular,previous){
 const thresholds=[.13,.045,.015];
 if(previous==null)return thresholds.filter(t=>angular<=t).length;
 let next=previous;
 while(next>0&&angular>thresholds[next-1]*1.12)next--;
 while(next<3&&angular<thresholds[next]*.88)next++;
 return next;
}
const lodRank=lod=>['high_lod','medium_lod','low_lod','lowest_lod'].indexOf(lod);
const goodGeometryId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)&&!/^0+$/.test(id);
export function buildTexturedObjects(store,width,height,{bounds=true,markers=true,agent=null,meshes=new Map(),legacy=new Map(),pbr=new Map(),request=()=>{},position=null,view=null,sculpts=new Map(),sculptGeometry=new Map(),primCore=null,limit=240000,completeScene=false,vertexCache=null,lodState=null}={}){
 const activeLods=new Set(),activeCacheKeys=new Set(),groups=new Map(),alphaGroups=new Set(),batchInfo=new Map(),legacyReady=new Set(),pbrReady=new Set(),unsupportedShapes={},legacyMaterials=new Set(),pbrMaterials=new Set();const missingMeshIds=new Map(),missingSculptIds=new Map();let invalidGeometryIds=0,meshInvisible=0,meshInstances=0,protectedSurfaceLod=0;let softOverrun=0,specialFaces=0,solidObjects=0,texturedObjects=0,mixedObjects=0,rendered=0,proxies=0,avatars=0,skipped=0,meshCount=0,triangles=0,primCount=0,culled=0,meshWaiting=0,meshUnavailable=0,sculptBounds=0,shapeBounds=0,sculptCount=0,budgetDeferred=0,meshCandidates=0,lodReduced=0,materialDeferred=0;
 const selection=sceneOrder(store,{position,view}),order=selection.order;culled=selection.culled;
 // Render actual mesh assets before tessellated sculpties or diagnostic boxes.
 // Reserve a useful share of the scene budget for ordinary prims/sculpts.
 for(const entry of order){const o=entry.o;entry.geom=!primCore&&o.pcode===9&&!o.state?geometry(o):null;entry.rank=o.pcode===47?0:o.meshId&&meshes.get(o.meshId)?1:entry.geom||(primCore&&o.form&&!o.sculpt)||o.sculptId&&sculpts.get(o.sculptId)?2:3;}
 order.sort((a,b)=>a.rank-b.rank||a.geometryPriority-b.geometryPriority);
 let meshTriangles=0,remainingMeshes=order.filter(e=>e.rank===1&&e.o.pcode===9&&!e.o.state).length;
 const meshBudget=Math.floor(limit*.55);
 const white={id:'',color:[1,1,1,1],su:1,sv:1,ou:0,ov:0,rotation:0,fullbright:false};
 for(const {o,t,priority,distance,geom:primitive} of order){
  const requested=new Map();
  const requestHere=(kind,id,priority)=>{const key=kind+id;if((requested.get(key)??Infinity)<=priority)return;requested.set(key,priority);request(kind,id,priority,o.regionKey);};
  const av=o.pcode===47;if(av){avatars++;if(!markers||(view?.firstPerson||view?.separateOwnMarker)&&o.uuid===agent)continue;}else if(o.pcode!==9||o.state){skipped++;continue;}
  let loaded=o.meshId?meshes.get(o.meshId):null;
  if(o.meshId)meshInstances++;
  if(o.meshId&&!loaded&&!meshes.has(o.meshId)){
    for(const id of new Set(Object.values(o.renderMaterials??{})))requestHere('pbr',id,priority-3);
  }
  if(loaded){
    meshCandidates++;
    const levels=[loaded,...(loaded.alternatives??[])],angular=Math.max(...o.scale)/Math.max(1,distance);
    const lodKey=o.id+":"+o.meshId,preferred=stableLodRank(angular,lodState?.get(lodKey));
    if(lodState){activeLods.add(lodKey);lodState.set(lodKey,preferred);}
    const available=Math.min(limit-triangles,meshBudget-meshTriangles);
    const indexed=levels.every(level=>lodRank(level.lod)>=0);
    const preferredLevels=indexed?(levels.filter(level=>lodRank(level.lod)>=preferred).length?levels.filter(level=>lodRank(level.lod)>=preferred):[levels[levels.length-1]]):levels.slice(Math.min(preferred,levels.length-1)),share=available/Math.max(1,remainingMeshes--),fair=Math.min(available,Math.max(1024,share*3,angular>.13?meshBudget*.12:0));
    let chosen=preferredLevels.find(level=>level.triangles<=fair)
       ??levels.find(level=>level.triangles<=fair)
       ??preferredLevels.find(level=>level.triangles<=available)
       ??levels.find(level=>level.triangles<=available);
    if(!chosen&&completeScene)chosen=levels.reduce((a,b)=>a.triangles<=b.triangles?a:b);
    if(completeScene&&angular>.045&&chosen&&chosen!==loaded){
      // Low LODs may explicitly omit whole material faces. For large nearby
      // objects retain the cheapest level that has all visible high-LOD faces.
      const essential=loaded.faces.flatMap((f,i)=>f?.indices.length&&((o.faces?.[i]?.color?.[3]??1)>=.02||o.renderMaterials?.[i])?[i]:[]);
      const coverage=level=>essential.every(i=>{
        const area=faceArea(loaded.faces[i]);return level.faces[i]?.indices.length&&(!area||faceArea(level.faces[i])>=area*.55);
      });
      if(!coverage(chosen)){
        const valid=levels.filter(coverage);
        if(valid.length){chosen=valid.reduce((a,b)=>a.triangles<=b.triangles?a:b);protectedSurfaceLod++;}
      }
    }
    if(!chosen){budgetDeferred++;skipped++;continue;}
    if(chosen!==loaded)lodReduced++;
    loaded=chosen;
  }
  if(primCore&&!av&&!o.sculpt&&o.form){
    const angular=Math.max(...o.scale)/Math.max(1,distance);
    let level=angular>.13?3:angular>.045?2:angular>.015?1:0;
    const available=limit-triangles,share=Math.max(24,available/Math.max(1,order.length-rendered-skipped));
    const fair=Math.min(available,Math.max(96,share*(angular>.13?12:5)));
    for(let i=level;i>=0;i--){
      const m=primCore.volume(o.form,i);
      if(!m)break;
      if(m.triangles<=fair||i===0&&m.triangles<=available){loaded=m;break;}
    }
    if(!loaded&&primCore.volume(o.form,0)){if(completeScene)loaded=primCore.volume(o.form,0);else{budgetDeferred++;skipped++;continue;}}
  }
  if(o.sculptId){
   const image=sculpts.get(o.sculptId);
   requestHere('sculpt',o.sculptId,priority-10);
   if(image){
    const angular=Math.max(...o.scale)/Math.max(1,distance);
    let detail=angular>.18?32:angular>.065?16:angular>.025?8:6;
    // Keep room for remaining objects; lower sculpt resolution, not partial meshes.
    const share=Math.max(32,(limit-triangles)/Math.max(1,order.length-rendered-skipped));
    while(detail>6&&detail*detail*2>share*(angular>.065?12:5))detail=detail>8?detail/2:6;
    const key=o.sculptId+':'+o.sculptType+':'+detail;
    if(primCore)loaded=primCore.sculpt(o.sculptId,image,o.sculptType,detail>=32?3:detail>=16?2:detail>=8?1:0);
    else{if(!sculptGeometry.has(key)){try{if(sculptGeometry.size>=1024)sculptGeometry.delete(sculptGeometry.keys().next().value);sculptGeometry.set(key,sculptMesh(image,o.sculptType,detail));}catch{sculptGeometry.set(key,null);}}loaded=sculptGeometry.get(key);}
   }
   for(const id of new Set((o.faces??[]).slice(0,1).filter(f=>f.color[3]>=.02).map(f=>f.id)))if(id&&id!=='5748deccf629461c9a36a35a221fe21f'&&id!=='8dcd4a482d3749099f78f7a9eb4ef903')requestHere('texture',id,priority+(image?2:80));
  }
  if(o.meshId)requestHere('mesh',o.meshId,priority-5);
  if(o.meshId&&!meshes.has(o.meshId)){for(const id of new Set((o.faces??[]).slice(0,8).filter(f=>f.color[3]>=.02).map(f=>f.id)))if(id&&id!=='5748deccf629461c9a36a35a221fe21f'&&id!=='8dcd4a482d3749099f78f7a9eb4ef903')requestHere('texture',id,priority+80);}
  let geom=av?ball:primitive,proxy=false;
  if(!loaded&&!geom){if(o.meshId){if(!goodGeometryId(o.meshId))invalidGeometryIds++;else if(meshes.has(o.meshId))meshUnavailable++;else{meshWaiting++;missingMeshIds.set(o.meshId,(missingMeshIds.get(o.meshId)??0)+1);}}else if(o.sculpt){sculptBounds++;if(o.sculptId){if(!goodGeometryId(o.sculptId))invalidGeometryIds++;else if(!sculpts.has(o.sculptId))missingSculptIds.set(o.sculptId,(missingSculptIds.get(o.sculptId)??0)+1);}}else {shapeBounds++;const k=shapeFamily(o.form);unsupportedShapes[k]=(unsupportedShapes[k]??0)+1;}if(!bounds){skipped++;continue;}if(o.faces?.length&&o.faces.every(f=>f.color[3]<.02||f.id==='8dcd4a482d3749099f78f7a9eb4ef903')){skipped++;continue;}geom=box;proxy=true;}
  const pieces=[];
  if(loaded){for(let i=0;i<loaded.faces.length;i++){const face=loaded.faces[i];if(face)pieces.push({face:i,mesh:face});}}
  else if(geom){
   // Default box/cylinder cap-and-side numbering, approximated projected UVs.
   const n=geom===box?4:geom===cyl?16:geom===tri?3:0;
   for(let i=0;i<geom.length;i+=3){let face=0;
     if(geom.faceIndices)face=geom.faceIndices[i/3];else if(n){const k=Math.floor(i/12),part=i%12;face=part===6?(geom===cyl?2:n+1):part===9?0:geom===cyl?1:k+1;}
     pieces.push({face,verts:geom.slice(i,i+3),uv:geom.uv?.slice(i,i+3)});
   }
  }
  const total=pieces.reduce((sum,piece)=>sum+(piece.mesh?.indices.length??3)/3,0);
  if(triangles+total>limit){if(!completeScene){budgetDeferred++;skipped++;continue;}softOverrun++;}
  const before=triangles;
  const scale=av?[.55,.55,1.75]:o.scale;
  const [rx,ry,rz]=[rotate(t.rot,[scale[0],0,0]),rotate(t.rot,[0,scale[1],0]),rotate(t.rot,[0,0,scale[2]])];
  const ox=t.pos[0]-(width-1)/2,oy=t.pos[2],oz=(height-1)/2-t.pos[1];
  const getWorld=([x,y,z])=>[ox+rx[0]*x+ry[0]*y+rz[0]*z,oy+rx[2]*x+ry[2]*y+rz[2]*z,oz-rx[1]*x-ry[1]*y-rz[1]*z];
  let drawn=false,hasSolid=false,hasTexture=false;const specialSeen=new Set();
  for(const piece of pieces){
   const f=av||proxy?{...white,color:av?(o.uuid===agent?[.91,.73,.38,1]:[.27,.8,.69,1]):[.47,.53,.6,Math.min(.18,o.rgba?.[3]??1)]}:(o.faces?.[piece.face]??{...white,color:o.rgba??white.color});
   const pbrId=!av&&!proxy?o.renderMaterials?.[piece.face]:null,legacyId=!av&&!proxy?f.materialId:null;
   if(pbrId){pbrMaterials.add(pbrId);requestHere('pbr',pbrId,priority-3);}
   else if(legacyId){legacyMaterials.add(legacyId);requestHere('legacy',legacyId,priority-3);}
   const pm=pbrId?pbr.get(pbrId):null,lm=!pbrId&&legacyId?legacy.get(legacyId):null;
   if(pm)pbrReady.add(pbrId);if(lm)legacyReady.add(legacyId);
   if(legacyId&&pbrId)legacyMaterials.add(legacyId); // diagnostic, PBR takes precedence
   const color=pm?pm.baseColor:f.color;
   // An opaque PBR face may deliberately have transparent legacy fallback.
   if(!pm&&(f.color[3]<.02||f.id==='8dcd4a482d3749099f78f7a9eb4ef903'))continue;
   if(pm?.mode==='BLEND'&&color[3]<.02)continue;
   const candidate=pm?(pm.base?.id??''):f.id;
   const texture=candidate==='5748deccf629461c9a36a35a221fe21f'||/^0+$/.test(candidate)?'':candidate;
   if(texture)requestHere('texture',texture,priority);
   const material=pm??lm,policy=alphaPolicy(material);
   const litMaterial=material?{material,fullbright:!pm&&!!f.fullbright}:null;
   const id=material?texture+'|'+material.kind+'|'+(pm?pbrId:legacyId)+'|'+Number(litMaterial.fullbright):texture;
   if(material)for(const {key,map} of mapSlots(material))if(key)requestHere(key.startsWith('data:')?'data':'texture',map.id,priority+4);
   if(color[3]<.995&&policy.mode!==5&&policy.mode!==6)alphaGroups.add(id);
   const indices=piece.mesh?.indices,positions=piece.mesh?.positions,uv=piece.mesh?.uv,verts=piece.verts;
   const n=indices?.length??3;
   let arr=groups.get(id);if(!arr){if(groups.size>=1024&&!completeScene){materialDeferred++;continue;}arr=new VertexBatch();groups.set(id,arr);batchInfo.set(id,{textureId:texture,alphaMode:policy.mode,alphaCutoff:policy.cutoff,litMaterial,stride:litMaterial?LIT_STRIDE:9});}
   arr.reserve(n*(litMaterial?LIT_STRIDE:9));
   if(texture)hasTexture=true;else hasSolid=true;
   if(!av&&!proxy&&(f.bump||f.shiny||f.glow||f.texgen)&&!specialSeen.has(piece.face)){specialSeen.add(piece.face);specialFaces++;}
   // Face identity, full world transform, UV/TE inputs, region origin and
   // resolved material must all match; LOD/shape geometry uses object identity.
   const cacheKey=vertexCache&&piece.mesh?String(o.id)+':'+piece.face:null;
   const signature=cacheKey===null?null:JSON.stringify([width,height,t.pos,t.rot,scale,f,!!pm,!!litMaterial]);
   if(cacheKey!==null){
     activeCacheKeys.add(cacheKey);
     const cached=vertexCache.get(cacheKey,piece.mesh,material,signature);
     if(cached){arr.append(cached);triangles+=n/3;drawn=true;continue;}
   }
   const beginVertex=arr.length;
   const co=Math.cos(f.rotation),si=Math.sin(f.rotation),[red,green,blue,opacity]=color;
   // Legacy TE is sRGB tint, glTF baseColorFactor already linear.
   const linear=v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4);
   const lr=pm?red:linear(red),lg=pm?green:linear(green),lb=pm?blue:linear(blue);
   for(let j=0;j<n;j+=3){
    const i0=indices?indices[j]:0,i1=indices?indices[j+1]:1,i2=indices?indices[j+2]:2;
    const vertex=k=>[positions[k*3],positions[k*3+1],positions[k*3+2]];
    const local=positions?[vertex(i0),vertex(i1),vertex(i2)]:verts;
    const [a,b,c]=local.map(getWorld),ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2],nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    const shade=f.fullbright?1:.64+.36*Math.abs((nx*.37+ny*.83+nz*.41)/(Math.hypot(nx,ny,nz)||1));
    const normals=piece.mesh?.normals;
    let axis=2,localNormal;
    if(!uv||f.texgen===2&&!normals){
      const [p,q,r]=local,ax=q[0]-p[0],ay=q[1]-p[1],az=q[2]-p[2],bx=r[0]-p[0],by=r[1]-p[1],bz=r[2]-p[2];
      localNormal=[ay*bz-az*by,az*bx-ax*bz,ax*by-ay*bx];
      const [x,y,z]=localNormal.map(Math.abs);
      axis=x>=y&&x>=z?0:y>=z?1:2;
    }
    const ids=[i0,i1,i2],points=[a,b,c];
    for(let k=0;k<3;k++){
      const p=local[k],id=ids[k],w=points[k];let x=piece.uv?piece.uv[k][0]-.5:uv?uv[id*2]-.5:axis===0?p[1]:p[0],y=piece.uv?piece.uv[k][1]-.5:uv?uv[id*2+1]-.5:axis===2?p[1]:p[2];
      if(!pm&&f.texgen===2&&!av&&!proxy){const n=normals?[normals[id*3],normals[id*3+1],normals[id*3+2]]:localNormal;const u=planarUV(p,n,scale);x=u[0]-.5;y=u[1]-.5;}
      let lit=shade;
      if(normals&&!f.fullbright){const q=rotate(t.rot,[normals[id*3]/scale[0],normals[id*3+1]/scale[1],normals[id*3+2]/scale[2]]);lit=.64+.36*Math.abs((q[0]*.37+q[2]*.83-q[1]*.41)/(Math.hypot(...q)||1));}
      const st=pm?pbrUV(x+.5,y+.5,pm.base):[(x*co+y*si)*f.su+.5+f.ou,1-((-x*si+y*co)*f.sv+.5+f.ov)];
      if(litMaterial){
       const q=normals?rotate(t.rot,[normals[id*3]/scale[0],normals[id*3+1]/scale[1],normals[id*3+2]/scale[2]]):null;
       const worldNormal=q?[q[0],q[2],-q[1]]:[nx,ny,nz],len=Math.hypot(...worldNormal)||1;
       arr.push(w[0],w[1],w[2],lr,lg,lb,opacity,...st,...worldNormal.map(v=>v/len),x+.5,y+.5);
      }else arr.push(w[0],w[1],w[2],lr*lit,lg*lit,lb*lit,opacity,...st);
    }
    triangles++;drawn=true;
   }
   if(cacheKey!==null)vertexCache.put(cacheKey,piece.mesh,material,signature,arr.data.slice(beginVertex,arr.length));
  }
  if(o.meshId&&loaded&&!drawn)meshInvisible++;
  if(drawn){rendered++;if(!av&&!proxy){if(hasTexture&&hasSolid)mixedObjects++;else if(hasTexture)texturedObjects++;else if(hasSolid)solidObjects++;}if(proxy)proxies++;else if(loaded){if(loaded.sculpt)sculptCount++;else if(loaded.primitive)primCount++;else{meshCount++;meshTriangles+=triangles-before;}}else if(!av)primCount++;}
 }
 if(vertexCache)vertexCache.removeInactive(activeCacheKeys);
 if(lodState)for(const key of lodState.keys())if(!activeLods.has(key))lodState.delete(key);
 return {batches:[...groups].map(([id,a])=>({id,...batchInfo.get(id),vertices:a.finish(),hasAlpha:alphaGroups.has(id)})),rendered,solidObjects,texturedObjects,mixedObjects,unsupportedShapes,legacyMaterialCount:legacyMaterials.size,pbrMaterialCount:pbrMaterials.size,legacyMaterialReady:legacyReady.size,pbrMaterialReady:pbrReady.size,specialFaces,proxies,avatars,skipped,meshCount,primCount,triangles,culled,meshWaiting,meshUnavailable,sculptBounds,shapeBounds,sculptCount,budgetDeferred,softOverrun,meshCandidates,lodReduced,materialDeferred,meshInstances,meshInvisible,protectedSurfaceLod,invalidGeometryIds,missingMeshIds:[...missingMeshIds],missingSculptIds:[...missingSculptIds],errors:store.errors};
}








