// Fixed worker pool: transfer raw mesh buffers and decoded typed arrays.
// No mesh parsing/decompression on the browser UI thread.
export class MeshDecoder {
 constructor(lanes=2){this.lanes=Array.from({length:lanes},()=>({worker:null,job:null,timer:null}));this.queue=[];this.closed=false;this.serial=0;this.completed=0;this.decodeMs=0;}
 decode(raw,{cached=false,persist=false}={}){if(this.closed)return Promise.reject(Error('Mesh decoder closed'));return new Promise((resolve,reject)=>{this.queue.push({id:++this.serial,raw,cached,persist,resolve,reject});this.next();});}
 next(){
  if(this.closed)return;
  for(const lane of this.lanes){
   if(lane.job||!this.queue.length)continue;
   lane.job=this.queue.shift();lane.job.started=performance.now();
   try{
    if(!lane.worker){
     const worker=new Worker(new URL('./mesh-worker.mjs',import.meta.url),{type:'module'});
     lane.worker=worker;
     worker.onmessage=({data})=>{if(lane.worker===worker&&data.id===lane.job?.id)this.finish(lane,data.error?Error(data.error):null,{mesh:data.mesh,record:data.record});};
     worker.onerror=()=>{if(lane.worker===worker)this.reset(lane,Error('Mesh worker failed'));};
    }
    const {id,raw,cached,persist}=lane.job;lane.timer=setTimeout(()=>this.reset(lane,Error('Mesh decode deadline exceeded')),30000);
    lane.worker.postMessage({id,raw,cached,persist},[raw]);
   }catch(error){this.reset(lane,error);}
  }
 }
 finish(lane,error,mesh){clearTimeout(lane.timer);const job=lane.job;lane.job=null;if(job){this.completed++;this.decodeMs+=performance.now()-job.started;error?job.reject(error):job.resolve(mesh);}this.next();}
 reset(lane,error){lane.worker?.terminate();lane.worker=null;this.finish(lane,error);}
 stop(){this.closed=true;for(const lane of this.lanes){clearTimeout(lane.timer);lane.worker?.terminate();lane.job?.reject(Error('Mesh decoder closed'));lane.job=null;}for(const job of this.queue)job.reject(Error('Mesh decoder closed'));this.queue=[];}
}
