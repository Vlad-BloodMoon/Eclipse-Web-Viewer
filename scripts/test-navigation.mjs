import assert from 'node:assert/strict';
import {panCamera,PoseSmoother,movementIntent,controlFrame,cameraPose,TURN_LEFT,TURN_RIGHT} from '../web/navigation.mjs';
assert.equal(movementIntent('ArrowRight'),TURN_RIGHT);
assert.equal(movementIntent('d'),TURN_RIGHT);
assert.equal(movementIntent('q'),TURN_LEFT);
assert.equal(movementIntent('ArrowRight',true),8);
assert.equal(movementIntent('ArrowLeft',true),4);
let f=controlFrame(0,TURN_RIGHT,.2);
assert.equal(f.flags,0);assert(f.heading<0);
f=controlFrame(f.heading,1|TURN_RIGHT,.2);
assert.equal(f.flags,1);assert(f.heading<-.5);
assert.equal(controlFrame(1,4,.2).heading,1);
assert.equal(controlFrame(0,TURN_LEFT|TURN_RIGHT,.2).heading,0);
assert(Math.abs(controlFrame(0,TURN_RIGHT,99).heading+.475)<1e-8);
const pos=[10,20,30],near=(a,b)=>assert(Math.abs(a-b)<1e-8);
const eye=p=>[p.target[0]+p.distance*Math.cos(p.pitch)*Math.sin(p.yaw),p.target[1]+p.distance*Math.sin(p.pitch),p.target[2]+p.distance*Math.cos(p.pitch)*Math.cos(p.yaw)];
const rear=cameraPose('rear',pos,0,0,8),front=cameraPose('front',pos,0,0,8);
near(eye(rear)[0],2);near(eye(front)[0],18);
for(const heading of [0,Math.PI/2,Math.PI,-Math.PI/2])for(const pitch of [-1.4,0,1.4]){
 const p=cameraPose('first',pos,heading,pitch,8);const e=eye(p);
 near(e[0],10);near(e[1],20.65);near(e[2],30);
}
console.log('Navigation: rotate vs strafe, bounded rotation, rear/front/first person camera pose passed');

assert.equal(movementIntent('PageUp'),16);assert.equal(movementIntent('PageDown'),32);
const smooth=new PoseSmoother();smooth.reset([0,0,0]);smooth.set([2,0,0]);assert(smooth.step(16));assert(smooth.current[0]>0&&smooth.current[0]<2);
for(let t=32;t<600;t+=16)smooth.step(t);
assert(Math.abs(smooth.current[0]-2)<.005);
smooth.set([100,0,0]);assert.deepEqual(smooth.current,[100,0,0]);
console.log('Pose interpolation converges without extrapolation, resets on teleport');

const panned=panCamera({yaw:0,pitch:0,distance:8,target:[0,0,0]},100,50,1000);
assert(panned[0]<0&&panned[1]>0&&panned[2]===0);
assert.deepEqual(panCamera({yaw:0,pitch:0,distance:8,target:[1,2,3]},0,0,1000),[1,2,3]);
