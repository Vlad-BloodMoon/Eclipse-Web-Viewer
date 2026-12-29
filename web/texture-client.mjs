// Device-local bounded pool. Keep slow/memory-constrained clients on one lane.
export class TextureDecoder{
 constructor(lanes=0){
  const cores=globalThis.navigator?.hardwareConcurrency??2,memory=globalThis.navigator?.deviceMemory??4;
  if(![1,2,4].includes(lanes))lanes=cores>=8&&memory>=8?4:cores>=4&&memory>=4?2:1;
  this.queue=[];this.lanes=Array.from({length:Math.max(1,Math.min(4,lanes))},()=>({worker:null,active:null,timer:null}));
  this.serial=0;this.closed=false;this.completed=0;this.waitMs=0;this.decodeMs=0;this.backends={openjpeg:0,javascript:0,native:0};this.reduced=0;
 }
 decode(kind,buffer,edge=1024,priority=0){if(this.closed)return Promise.reject(Error('Decoder closed'));
  return new Promise((resolve,reject)=>{if(this.queue.length>=16){reject(Error('Decoder queue budget'));return;}this.queue.push({id:++this.serial,kind,buffer,edge,priority,resolve,reject,queued:performance.now()});this.queue.sort((a,b)=>a.priority-b.priority||a.id-b.id);this.next();});}
 next(){
  if(this.closed)return;
  for(const lane of this.lanes){
   if(lane.active||!this.queue.length)continue;
   lane.active=this.queue.shift();lane.active.started=performance.now();
   try{
    if(!lane.worker){
     const worker=new Worker(new URL('./texture-worker.mjs',import.meta.url),{type:'module'});
     lane.worker=worker;
     worker.onmessage=({data})=>{if(lane.worker!==worker||data.id!==lane.active?.id)return;this.finish(lane,data.error?Error(data.error):null,data);};
     worker.onerror=()=>{if(lane.worker===worker)this.reset(lane,Error('Texture worker failed'));};
    }
    lane.timer=setTimeout(()=>this.reset(lane,Error('Texture decode deadline exceeded')),15000);
    const {id,kind,buffer,edge}=lane.active;lane.worker.postMessage({id,kind,buffer,edge},[buffer]);
   }catch(error){this.reset(lane,error);}
  }
 }
 finish(lane,error,data){clearTimeout(lane.timer);const a=lane.active;lane.active=null;if(a){this.completed++;this.waitMs+=a.started-a.queued;this.decodeMs+=performance.now()-a.started;if(error)a.reject(error);else{if(Object.hasOwn(this.backends,data.codec))this.backends[data.codec]++;if(data.reduce>0)this.reduced++;a.resolve(data);}}this.next();}
 reset(lane,error){lane.worker?.terminate();lane.worker=null;this.finish(lane,error);}
 stop(){this.closed=true;for(const lane of this.lanes){clearTimeout(lane.timer);lane.worker?.terminate();lane.worker=null;lane.active?.reject(Error('Decoder closed'));lane.active=null;}for(const a of this.queue)a.reject(Error('Decoder closed'));this.queue=[];}
}
