// Device-local bounded immutable raw asset cache. Separate scopes by avatar
// and origin. No credentials, session tokens or CAPS URLs stored.
const DB='eclipse-assets-v1',MAX_ASSET=16*1024*1024,MAX_PENDING=64*1024*1024;
function open(){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(DB,1);
  req.onupgradeneeded=()=>{const db=req.result;db.createObjectStore('assets',{keyPath:'key'}).createIndex('time','time');db.createObjectStore('meta');};
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Cache blocked'));
 });
}
const decodedKind=kind=>kind.startsWith('decoded-');
const decodedKey=k=>/\|decoded-(texture|data|sculpt|mesh-v1)\|[0-9a-f]{32}$/.test(k);
const key=(scope,kind,id)=>scope+'|'+(kind==='mesh'||kind==='pbr'||kind.startsWith('decoded-')?kind:'image')+'|'+id;
export class LocalAssetCache{
 constructor(scope,limitMiB=1536){this.scope=scope;const size=[640,1536,3072].includes(limitMiB)?limitMiB:1536;this.rawLimit=Math.floor(size*.4)*1048576;this.decodedLimit=size*1048576-this.rawLimit;this.maxFiles=Math.round(size/640*4096);this.db=open().catch(()=>null);this.hits=0;this.closed=false;this.pending=new Map();this.pendingBytes=0;this.writing=null;this.writingEntries=new Map();this.flushTimer=null;this.writeBatches=0;this.droppedWrites=0;this.db.then(db=>{if(db&&!this.closed)this.trim(db);});}
 trim(db){
  try{
   const tx=db.transaction(['assets','meta'],'readwrite'),store=tx.objectStore('assets'),meta=tx.objectStore('meta');
   for(const decoded of [false,true]){
    const bucket=decoded?'decodedTotals':'totals',limit=decoded?this.decodedLimit:this.rawLimit,m=meta.get(bucket);
    m.onsuccess=()=>{
     const total=m.result;if(!total||total.bytes<=limit&&total.count<=this.maxFiles)return;
     const cursor=store.index('time').openCursor();
     cursor.onsuccess=()=>{const c=cursor.result;if(c&&(total.bytes>limit||total.count>this.maxFiles)){if(decodedKey(c.primaryKey)===decoded){total.bytes-=c.value.size;total.count--;c.delete();}c.continue();}else meta.put(total,bucket);};
    };
   }
  }catch{/* cache remains best effort */}
 }
 async get(kind,id){
  const k=key(this.scope,kind,id),queued=this.pending.get(k)??this.writingEntries.get(k);if(queued&&!this.closed){this.hits++;return queued.data.slice(0);}
  const db=await this.db;if(!db||this.closed)return null;
  try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction('assets','readonly'),store=tx.objectStore('assets'),r=store.get(key(this.scope,kind,id));let data=null;
   r.onsuccess=()=>{const entry=r.result;if(entry&&entry.data?.byteLength<=MAX_ASSET){data=entry.data;}};
   tx.oncomplete=()=>{if(data)this.hits++;resolve(data);};tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
  });}catch{return null;}
 }
 put(kind,id,data){
  if(this.closed||!data?.byteLength||data.byteLength>MAX_ASSET)return Promise.resolve();
  const k=key(this.scope,kind,id),old=this.pending.get(k);
  if(this.pendingBytes-(old?.data.byteLength??0)+data.byteLength>MAX_PENDING){this.droppedWrites++;return Promise.resolve();}
  return new Promise(resolve=>{
   if(old){this.pendingBytes-=old.data.byteLength;old.waiters.push(resolve);old.data=data;}
   else this.pending.set(k,{key:k,data,decoded:decodedKind(kind),waiters:[resolve]});
   this.pendingBytes+=data.byteLength;
   this.scheduleFlush();
  });
 }
 scheduleFlush(){
  if(this.writing||this.flushTimer!==null||!this.pending.size)return;
  // One short read/write transaction for a group instead of one per asset.
  // Cache reads and first-render work can progress before the next group.
  this.flushTimer=setTimeout(()=>{this.flushTimer=null;this.flush();},16);
 }
 flush(){
  if(this.writing)return this.writing;
  if(this.flushTimer!==null){clearTimeout(this.flushTimer);this.flushTimer=null;}
  if(!this.pending.size)return Promise.resolve();
  const batch=[];let bytes=0;
  for(const [k,item] of this.pending){
   if(batch.length>=16||batch.length&&bytes+item.data.byteLength>8*1024*1024)break;
   this.pending.delete(k);this.pendingBytes-=item.data.byteLength;bytes+=item.data.byteLength;batch.push(item);
  }
  this.writingEntries=new Map(batch.map(item=>[item.key,item]));
  this.writing=this.writeBatch(batch).catch(()=>{}).finally(()=>{
   for(const item of batch)for(const done of item.waiters)done();
   this.writing=null;this.writingEntries.clear();if(!this.closed)this.scheduleFlush();
  });
  return this.writing;
 }
 async writeBatch(batch){
  const db=await this.db;if(!db)return;
  this.writeBatches++;
  await new Promise((resolve,reject)=>{
   const tx=db.transaction(['assets','meta'],'readwrite'),store=tx.objectStore('assets'),meta=tx.objectStore('meta');
   for(const decoded of [false,true]){
    const items=batch.filter(item=>item.decoded===decoded);if(!items.length)continue;
    const bucket=decoded?'decodedTotals':'totals',limit=decoded?this.decodedLimit:this.rawLimit,m=meta.get(bucket),fresh=new Set(items.map(item=>item.key));
    m.onsuccess=()=>{
     const total=m.result??{bytes:0,count:0};let remaining=items.length;
     const finish=()=>{
      if(--remaining)return;
      if(total.bytes<=limit&&total.count<=this.maxFiles){meta.put(total,bucket);return;}
      const cursor=store.index('time').openCursor();
      cursor.onsuccess=()=>{const c=cursor.result;if((total.bytes>limit||total.count>this.maxFiles)&&c){if(!fresh.has(c.primaryKey)&&decodedKey(c.primaryKey)===decoded){total.bytes-=c.value.size;total.count--;c.delete();}c.continue();}else meta.put(total,bucket);};
     };
     for(const item of items){
      const old=store.get(item.key);
      old.onsuccess=()=>{
       if(old.result)total.bytes-=old.result.size;else total.count++;
       total.bytes+=item.data.byteLength;store.put({key:item.key,time:Date.now(),size:item.data.byteLength,data:item.data});finish();
      };
     }
    };
   }
   tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
  });
 }
 async stop(){
  this.closed=true;if(this.flushTimer!==null){clearTimeout(this.flushTimer);this.flushTimer=null;}
  // A normal logout preserves queued data; no writes are accepted afterwards.
  while(this.writing||this.pending.size)await this.flush();
  (await this.db)?.close();
 }
}
export function clearAssetCache(){
 return new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(DB);r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Close other Eclipse tabs first.'));});
}
