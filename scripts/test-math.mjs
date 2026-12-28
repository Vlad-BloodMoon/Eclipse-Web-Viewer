import assert from 'node:assert/strict';
import { multiply, lookAt, perspective } from '../web/math.mjs';
function transform(m,v){return [0,1,2,3].map(r=>v.reduce((sum,x,c)=>sum+m[c*4+r]*x,0));}
const near=(a,b)=>Math.abs(a-b)<1e-5;
const view=lookAt([0,0,5],[0,0,0]);
assert.deepEqual(transform(view,[0,0,5,1]), [0,0,0,1]);
const p=perspective(Math.PI/3,1,0.1,100);
for(const [z,d] of [[-0.1,0],[-100,1]]){const clip=transform(p,[0,0,z,1]);assert.ok(near(clip[2]/clip[3],d));}
const center=transform(multiply(p,view),[0,0,0,1]); assert.ok(near(center[0],0)&&near(center[1],0)&&center[2]>0&&center[2]<center[3]);
console.log('Camera and WebGPU projection tests passed.');
