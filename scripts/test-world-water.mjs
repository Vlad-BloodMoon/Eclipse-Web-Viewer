import assert from 'node:assert/strict';
import {waterRegions,waterVertices} from '../web/world-water.mjs';
const east={width:256,height:256,offset:[512,0],water:31};
const north={width:512,height:512,offset:[0,256],water:12};
const rootW=512,rootH=256;
const area=r=>(r.x1-r.x0)*(r.z1-r.z0);
const overlap=(a,b)=>a.x0<b.x1&&a.x1>b.x0&&a.z0<b.z1&&a.z1>b.z0;
const regions=waterRegions(rootW,rootH,20,[east,north]);
for(let i=0;i<regions.length;i++)for(let j=i+1;j<regions.length;j++)assert(!overlap(regions[i],regions[j]),'Overlapping water polygons');
assert.equal(regions.reduce((a,r)=>a+area(r),0),16384**2);
const known=regions.filter(r=>!r.horizon);
assert.deepEqual(known,[{x0:-255.5,x1:256.5,z0:-128.5,z1:127.5,y:20,horizon:false},
 {x0:256.5,x1:512.5,z0:-128.5,z1:127.5,y:31,horizon:false},
 {x0:-255.5,x1:256.5,z0:-640.5,z1:-128.5,y:12,horizon:false}]);
const point=(rs,x,z)=>rs.filter(r=>r.x0<=x&&x<r.x1&&r.z0<=z&&z<r.z1);
assert.equal(point(regions,300,0)[0].y,31);
assert.equal(point(regions,0,-300)[0].y,12);
assert.equal(point(regions,300,-300)[0].y,20);
assert.equal(point(waterRegions(512,256,20,[north]),300,0)[0].horizon,true);
assert.equal(point(waterRegions(512,256,20,[{...east,water:40}]),300,0)[0].y,40);
assert.equal(waterRegions(512,256,20,[east,east,{...east,offset:[0,0]}]).filter(r=>!r.horizon).length,2);
assert.equal(waterRegions(512,256,null,[east]).length,1);
assert.equal(waterRegions(512,256,NaN,[]).length,0);
const vertices=waterVertices(512,256,20,[east,north]);
assert.equal(vertices.length,regions.length*36);
for(let i=0;i<regions.length;i++){const r=regions[i];for(let j=0;j<6;j++){assert.equal(vertices[i*36+j*6+1],r.y);assert.equal(vertices[i*36+j*6+3],+r.horizon);}}
console.log('Real simulator water levels, seam coordinates, non-overlap, replacement/removal, unknown heights and horizon flags passed.');
