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
function color(data){try{const r=new Reader(data);r.take(16);let b;while((b=r.u8())!==0){while(b&128)b=r.u8();r.take(16);}return Array.from(r.take(4),v=>(255-v)/255);}catch{return [.8,.8,.8,1];}}
function extra(data){try{const r=new Reader(data);let sculpt=false;for(let n=r.u8();n;n--){const k=r.u16();r.bin(4);if(k===0x30||k===0x60)sculpt=true;}return sculpt;}catch{return true;}}
function shape(r,compressed){const path=r.u8(),profile=compressed?null:r.u8(),begin=r.u16(),end=r.u16(),args=Array.from(r.take(11)),p=compressed?r.u8():profile;return {path,profile:p,begin,end,args,profileBegin:r.u16(),profileEnd:r.u16(),hollow:r.u16()};}
const hex=bytes=>Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
function full(r){const id=r.u32(),state=r.u8(),uuid=hex(r.take(16));r.take(4);const pcode=r.u8();r.take(2);const scale=r.vec(),motion=new Reader(r.bin(1));let pos,rot;const size=motion.b.length;
  if([60,76,124,140].includes(size)){if(size===76||size===140)motion.take(16);pos=motion.vec();motion.take(24);rot=quat(motion.vec());}
  const parent=r.u32();r.u32();const form=shape(r,false),te=r.bin(2);r.bin(1);r.bin(2);r.bin(2);r.bin(1);r.take(4);r.bin(1);r.bin(1);const sculpt=extra(r.bin(1));r.take(32+4+1+4+1+12+12);
  return {id,uuid,state,pcode,scale,pos,rot,parent,form,rgba:color(te),sculpt};
}
function compressed(data){const r=new Reader(data),uuid=hex(r.take(16));const id=r.u32(),pcode=r.u8(),state=r.u8();r.take(6);const scale=r.vec(),pos=r.vec(),rot=quat(r.vec()),flags=r.u32();r.take(16);
  if(flags&128)r.take(12);const parent=flags&32?r.u32():0;
  if(flags&2)r.take(1);else if(flags&1){r.u32();r.bin(4);}
  if(flags&4){r.str();r.take(4);}if(flags&512)r.str();if(flags&8)r.take(86);
  const start=r.i;for(let n=r.u8();n;n--){r.u16();r.bin(4);}const sculpt=extra(data.subarray(start,r.i));
  if(flags&16)r.take(25);if(flags&256)r.str();const form=shape(r,true),te=r.bin(4);
  return {id,uuid,state,pcode,scale,pos,rot,parent,form,rgba:color(te),sculpt};
}
function terse(data){const r=new Reader(data),id=r.u32();r.u8();if(r.u8())r.take(16);const pos=r.vec();r.take(12);const rot=normalize(Array.from({length:4},()=>r.u16()/65535*2-1));return {id,pos,rot};}
const valid=v=>v?.every(n=>Number.isFinite(n)&&Math.abs(n)<100000);
export class ObjectStore {
  constructor(){this.items=new Map();this.errors=0;this.limit=15000;}
  apply(msg,bytes){const r=new Reader(bytes);let changed=false;try{
    if(msg===16){for(let n=r.u8();n;n--){const id=r.u32();this.items.delete(id);for(const [k,o] of this.items)if(o.parent===id)this.items.delete(k);changed=true;}return changed;}
    r.take(10);for(let n=r.u8();n;n--){let o;
      if(msg===12)o=full(r);
      else if(msg===13){r.u32();const blob=r.bin(2);try{o=compressed(blob);}catch{this.errors++;continue;}}
      else if(msg===15){const blob=r.bin(1),te=r.bin(2);try{o=terse(blob);}catch{this.errors++;continue;}const old=this.items.get(o.id);if(old&&valid(o.pos)){Object.assign(old,o);if(te.length>4)old.rgba=color(te.subarray(4));changed=true;}continue;}
      else break;
      if(o&&valid(o.pos)&&valid(o.scale)&&o.scale.every(v=>v>0)&&o.id&&(this.items.has(o.id)||this.items.size<this.limit)){this.items.set(o.id,o);changed=true;}
    }
  }catch{this.errors++;}return changed;}
}
const qmul=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
const rotate=(q,v)=>qmul(qmul(q,[...v,0]),[-q[0],-q[1],-q[2],q[3]]).slice(0,3);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
function world(o,items,depth=0){if(depth>12)return null;if(!o.parent)return {pos:o.pos,rot:o.rot};const p=items.get(o.parent);if(!p||p.pcode!==9)return null;const t=world(p,items,depth+1);return t?{pos:add(t.pos,rotate(t.rot,o.pos)),rot:qmul(t.rot,o.rot)}:null;}
function prism(n){const points=Array.from({length:n},(_,i)=>{const a=2*Math.PI*i/n+(n===4?Math.PI/4:0),r=n===4?Math.SQRT1_2:.5;return [r*Math.cos(a),r*Math.sin(a)];});const out=[];for(let i=0;i<n;i++){const a=points[i],b=points[(i+1)%n],l=[...a,-.5],m=[...b,-.5],u=[...a,.5],v=[...b,.5];out.push(l,m,v,l,v,u,[0,0,-.5],m,l,[0,0,.5],u,v);}return out;}
function sphere(){const out=[],p=(i,j)=>{const a=Math.PI*i/10,b=2*Math.PI*j/16;return [.5*Math.sin(a)*Math.cos(b),.5*Math.sin(a)*Math.sin(b),.5*Math.cos(a)];};for(let i=0;i<10;i++)for(let j=0;j<16;j++)out.push(p(i,j),p(i+1,j),p(i+1,j+1),p(i,j),p(i+1,j+1),p(i,j+1));return out;}
const box=prism(4),cyl=prism(16),tri=prism(3),ball=sphere();
function geometry(o){const s=o.form;if(o.sculpt||s.begin||s.end||s.profileBegin||s.profileEnd||s.hollow||s.args.slice(2).some(Boolean))return null;
 const profile=s.profile&15;if(s.path===16&&s.args[0]===100&&s.args[1]===100)return profile===1?box:profile===0?cyl:profile===3?tri:null;
 if(s.path===32&&profile===5)return ball;return null;}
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
