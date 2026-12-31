import assert from 'node:assert/strict';
import {ENV_BYTES,packEnvironment,sampleTrack,sampleEnvironment,slerp,environmentAssets,cloudDomeUV} from '../web/environment.mjs';
const a={ambient:[0,0,0],sun_rotation:[0,0,0,1],cloud_id:'a'},b={ambient:[1,1,1],sun_rotation:[0,0,1,0],cloud_id:'b'};
const track=[[.25,a],[.75,b]];
assert.deepEqual(sampleTrack(track,.5).ambient,[.5,.5,.5]);
assert.deepEqual(sampleTrack(track,0).ambient,[.5,.5,.5]);
assert.deepEqual(slerp([0,0,0,1],[0,0,0,-1],.5),[0,0,0,1]);
assert.ok(Math.abs(sampleTrack(track,.5).sun_rotation[2]-Math.SQRT1_2)<1e-8);
const env={cycle:{phase:.25,length:100,altitudes:[1000,2000,3000],tracks:[[[0,{normal_map:'w'}]],track,[],[[0,{ambient:[.2,.2,.2]}]],[]]}};
assert.deepEqual(sampleEnvironment(env,25,0).ambient,[.5,.5,.5]);
assert.deepEqual(sampleEnvironment(env,0,1500).ambient,[0,0,0]);
assert.deepEqual(sampleEnvironment(env,0,3500).ambient,[.2,.2,.2]);
assert.deepEqual(environmentAssets(env,0,0),[{kind:'data',id:'a'},{kind:'data',id:'w'}]);
assert.equal(packEnvironment({},Array(16).fill(0)).byteLength,ENV_BYTES);
assert.ok(packEnvironment({},Array(16).fill(0)).every(Number.isFinite));
const custom={cloud_id:'c',normal_map:'w',sun_id:'s',moon_id:'m',cloud_density:[.1,.2,.8],cloud_detail:[.3,.4,.5],max_y:2000,distance_multiplier:.9};
assert.deepEqual(environmentAssets(custom,0,0),[{kind:'data',id:'c'},{kind:'data',id:'w'},{kind:'texture',id:'s'},{kind:'texture',id:'m'}]);
const packed=packEnvironment(custom,Array(16).fill(0),0,true,true,true,true);
assert.equal(packed[72],2000);assert.equal(packed[76],1);assert.equal(packed[77],1);
assert.ok(Math.abs(packed[66]-.8)<1e-6);
console.log('Environment cycle, EEP optics and actual celestial texture packing passed');


const palette={compat_haze:true,compat_horizon:[.5,.7,.9],compat_density:[.1,.2,.3],compat_haze_horizon:.15,compat_haze_density:.12,horizon:[.2,.3,.4],density:[.7,.8,.9]};
const compatible=packEnvironment(palette,Array(16).fill(0));
const experimental=packEnvironment(palette,Array(16).fill(0),0,false,false,false,false,false);
assert.ok(Math.abs(compatible[16]-.5)<1e-6&&Math.abs(experimental[16]-.2)<1e-6);
assert.equal(compatible[74],1);assert.equal(experimental[74],0);

// Analytic projection: independent sphere geometry, axes and inverse scale.
// The horizon is continuous and never divides by ray elevation.
const near=(a,b,eps=1e-8)=>assert.ok(Math.abs(a-b)<eps,`${a} != ${b}`);
for(const y of [-.01,0,.01,.15,.5,1]){
 const x=Math.sqrt(1-y*y),uv=cloudDomeUV([x,y,0],1);
 const t=x===0?.04:2*(uv[0]+.5)/x;
 near((t*x)**2+(.96+t*y)**2,1);
 near(uv[1],.5);
 assert.ok(uv.every(Number.isFinite));
}
const east=cloudDomeUV([1,0,0],1),west=cloudDomeUV([-1,0,0],1);
near(east[0]-west[0],.28);
near(cloudDomeUV([0,0,-1],1)[1],.36);
near(cloudDomeUV([0,0,1],1)[1],.64);
near(cloudDomeUV([1,0,0],.5)[0]-.5,2*(east[0]-.5));
assert.ok(Math.abs(cloudDomeUV([1,.0001,0],1)[0]-east[0])<.001);
assert.equal(cloudDomeUV([0,0,0],1),null);
assert.equal(cloudDomeUV([1,0,0],0),null);
console.log('Cloud dome intersections, axes, scale and horizon continuity passed');

// EEP controls must not be silently clipped to the old prototype ranges.
const extended=packEnvironment({haze_horizon:2.5,haze_density:4.7,density_multiplier:.25,distance_multiplier:125,cloud_scroll:[-42,48],gamma:12,glow:[5,0,3]},Array(16).fill(0),0,false,false,false,false,false);
near(extended[19],2.5);near(extended[23],4.7,1e-6);near(extended[46],.25);near(extended[73],125);near(extended[52],-42);near(extended[53],48);near(extended[35],12);near(extended[79],3);
const defaults=packEnvironment({},Array(16).fill(0),0,false,false,false,false,false);
near(defaults[16],.4954,1e-6);near(defaults[23],.7,1e-6);near(defaults[32],.25);
console.log('EEP reference control ranges and missing-field defaults passed');


const {localEnvironment,presetPhase,direction}=await import('../web/environment.mjs');
const q=(angle)=>[0,-Math.sin(angle/2),0,Math.cos(angle/2)];
const defaultCycle={cycle:{phase:0,length:100,altitudes:[1000,2000,3000],tracks:[[],[[0,{sun_rotation:q(0),moon_id:'m'}],[.25,{sun_rotation:q(Math.PI/2),moon_id:'m'}],[.5,{sun_rotation:q(Math.PI),moon_id:'m'}],[.75,{sun_rotation:q(3*Math.PI/2),moon_id:'m'}]],[],[],[]]}};
near(presetPhase(defaultCycle,'midday'),.25);
near(presetPhase(defaultCycle,'midnight'),.75);
near(presetPhase(defaultCycle,'sunrise'),0);
near(presetPhase(defaultCycle,'sunset'),.5);
const shared={sun:[1,0,0],moon_id:'custom'};
assert.equal(localEnvironment(shared,defaultCycle,'eep').moon_id,'custom');
assert.equal(localEnvironment(shared,defaultCycle,'midnight').moon_id,'m');
assert.deepEqual(localEnvironment(shared,null,'midnight'),shared);
near(direction(localEnvironment(shared,defaultCycle,'midday').sun_rotation)[1],1);
const giant=packEnvironment({moon_rotation:q(Math.PI/2),moon_scale:20,sun_scale:20,moon_brightness:.3},Array(16).fill(0));
near(giant[39],20);near(giant[44],20);near(giant[80],.3,1e-6);near(giant[81],1);
console.log('OpenSim default phase presets and full celestial scale/brightness passed');
