// Device-local bounded immutable raw asset cache. Separate scopes by avatar
// and origin. No credentials, session tokens or CAPS URLs stored.
const DB='eclipse-assets-v1',MAX_BYTES=256*1024*1024,MAX_DECODED_BYTES=384*1024*1024,MAX_FILES=4096,MAX_ASSET=16*1024*1024;
function open(){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(DB,1);
  req.onupgradeneeded=()=>{const db=req.result;db.createObjectStore('assets',{keyPath:'key'}).createIndex('time','time');db.createObjectStore('meta');};
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Cache blocked'));
 });
}
const decodedKind=kind=>kind.startsWith('decoded-');
const decodedKey=k=>/\|decoded-(texture|data|sculpt)\|[0-9a-f]{32}$/.test(k);
const key=(scope,kind,id)=>scope+'|'+(kind==='mesh'||kind==='pbr'||kind.startsWith('decoded-')?kind:'image')+'|'+id;
export class LocalAssetCache{
 constructor(scope){this.scope=scope;this.db=open().catch(()=>null);this.hits=0;this.closed=false;}
 async get(kind,id){
  const db=await this.db;if(!db||this.closed)return null;
  try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction('assets','readonly'),store=tx.objectStore('assets'),r=store.get(key(this.scope,kind,id));let data=null;
   r.onsuccess=()=>{const entry=r.result;if(entry&&entry.data?.byteLength<=MAX_ASSET){data=entry.data;}};
   tx.oncomplete=()=>{if(data)this.hits++;resolve(data);};tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
  });}catch{return null;}
 }
 async put(kind,id,data){
  if(this.closed||!data?.byteLength||data.byteLength>MAX_ASSET)return;
  const db=await this.db;if(!db||this.closed)return;
  try{await new Promise((resolve,reject)=>{
   const tx=db.transaction(['assets','meta'],'readwrite'),store=tx.objectStore('assets'),meta=tx.objectStore('meta'),k=key(this.scope,kind,id),decoded=decodedKind(kind),bucket=decoded?'decodedTotals':'totals',limit=decoded?MAX_DECODED_BYTES:MAX_BYTES,m=meta.get(bucket);
   m.onsuccess=()=>{
    const total=m.result??{bytes:0,count:0},old=store.get(k);
    old.onsuccess=()=>{
     if(old.result)total.bytes-=old.result.size;else total.count++;
     total.bytes+=data.byteLength;store.put({key:k,time:Date.now(),size:data.byteLength,data});
     if(total.bytes<=limit&&total.count<=MAX_FILES){meta.put(total,bucket);return;}
     const cursor=store.index('time').openCursor();
     cursor.onsuccess=()=>{const c=cursor.result;if((total.bytes>limit||total.count>MAX_FILES)&&c){if(c.primaryKey===k||decodedKey(c.primaryKey)!==decoded){c.continue();return;}total.bytes-=c.value.size;total.count--;c.delete();c.continue();}else meta.put(total,bucket);};
    };
   };
   tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
  });}catch{/* quota/private mode: cache must never break rendering */}
 }
 stop(){this.closed=true;this.db.then(db=>db?.close());}
}
export function clearAssetCache(){
 return new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(DB);r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Close other Eclipse tabs first.'));});
}

