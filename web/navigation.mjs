// Local input intents. Only the six low bits are OpenSim movement flags.
export const TURN_LEFT=64,TURN_RIGHT=128;
export function movementIntent(key,shift=false){
 const k=key.toLowerCase();
 if(k==='arrowleft'||k==='a'||k==='q')return shift?4:TURN_LEFT;
 if(k==='arrowright'||k==='d')return shift?8:TURN_RIGHT;
 return ({arrowup:1,w:1,z:1,arrowdown:2,s:2,' ':16})[k]??0;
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
