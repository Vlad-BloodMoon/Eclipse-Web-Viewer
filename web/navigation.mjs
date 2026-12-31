// Local input intents. Only the six low bits are OpenSim movement flags.
export const TURN_LEFT=64,TURN_RIGHT=128;
export function movementIntent(key,shift=false){
 const k=key.toLowerCase();
 if(k==='arrowleft'||k==='a'||k==='q')return shift?4:TURN_LEFT;
 if(k==='arrowright'||k==='d')return shift?8:TURN_RIGHT;
 return ({arrowup:1,w:1,z:1,arrowdown:2,s:2,' ':16,pageup:16,pagedown:32})[k]??0;
}
export function normalizeHeading(angle){return Math.atan2(Math.sin(angle),Math.cos(angle));}
export function controlFrame(heading,intents,seconds){
 const turn=Number(!!(intents&TURN_LEFT))-Number(!!(intents&TURN_RIGHT));
 return {heading:normalizeHeading(heading+turn*1.9*Math.max(0,Math.min(.25,seconds))),flags:intents&63};
}
export function cameraPose(mode,position,heading,pitch=.32,distance=8,eyeHeight=.65){
 const yaw=heading-Math.PI/2+(mode==='front'?Math.PI:0);
 if(mode==='first'){
   const eye=[position[0],position[1]+eyeHeight,position[2]];
   return {yaw,pitch,distance:1,target:[eye[0]-Math.cos(pitch)*Math.sin(yaw),eye[1]-Math.sin(pitch),eye[2]-Math.cos(pitch)*Math.cos(yaw)]};
 }
 return {yaw,pitch,distance,target:[position[0],position[1]+1,position[2]]};
}

// Interpolate only between authoritative samples, never invent movement.
export class PoseSmoother {
 reset(pos){this.current=[...pos];this.target=[...pos];this.time=null;}
 set(pos){if(!this.current||Math.hypot(...pos.map((v,i)=>v-this.current[i]))>12)this.reset(pos);else this.target=[...pos];}
 step(now){
  if(!this.current)return false;
  const dt=this.time===null?16:Math.max(0,Math.min(100,now-this.time));this.time=now;
  const distance=Math.hypot(...this.target.map((v,i)=>v-this.current[i]));
  if(distance<.005){this.current=[...this.target];return false;}
  const a=1-Math.exp(-dt/65);
  this.current=this.current.map((v,i)=>v+(this.target[i]-v)*a);
  return true;
 }
}

// Screen-plane translation, independent of avatar facing and simulator movement.
export function panCamera(pose,dx,dy,height){
 const {yaw,pitch,distance,target}=pose;
 const units=2*distance*Math.tan(Math.PI/6)/Math.max(1,height);
 const right=[Math.cos(yaw),0,-Math.sin(yaw)],up=[-Math.sin(pitch)*Math.sin(yaw),Math.cos(pitch),-Math.sin(pitch)*Math.cos(yaw)];
 return target.map((v,i)=>v+units*(-dx*right[i]+dy*up[i]));
}
