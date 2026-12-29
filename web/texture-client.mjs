// One decoding worker per connected viewer, with a bounded queue (the existing
// asset scheduler limits outstanding work) and a deadline per job.
export class TextureDecoder{
 constructor(){this.queue=[];this.worker=null;this.active=null;this.serial=0;this.closed=false;}
 decode(kind,buffer){if(this.closed)return Promise.reject(Error('Decoder closed'));
  return new Promise((resolve,reject)=>{if(this.queue.length>=8){reject(Error('Decoder queue budget'));return;}this.queue.push({id:++this.serial,kind,buffer,resolve,reject});this.next();});}
 next(){
  if(this.closed||this.active||!this.queue.length)return;
  if(!this.worker){
   this.worker=new Worker(new URL('./texture-worker.mjs',import.meta.url),{type:'module'});
   this.worker.onmessage=({data})=>{if(data.id!==this.active?.id)return;this.finish(data.error?Error(data.error):null,data);};
   this.worker.onerror=()=>this.reset(Error('Texture worker failed'));
  }
  this.active=this.queue.shift();
  this.timer=setTimeout(()=>this.reset(Error('Texture decode deadline exceeded')),15000);
  const {id,kind,buffer}=this.active;this.worker.postMessage({id,kind,buffer},[buffer]);
 }
 finish(error,data){clearTimeout(this.timer);const a=this.active;this.active=null;if(a){if(error)a.reject(error);else a.resolve(data);}this.next();}
 reset(error){this.worker?.terminate();this.worker=null;this.finish(error);}
 stop(){this.closed=true;clearTimeout(this.timer);this.worker?.terminate();this.worker=null;this.active?.reject(Error('Decoder closed'));this.active=null;for(const a of this.queue)a.reject(Error('Decoder closed'));this.queue=[];}
}
