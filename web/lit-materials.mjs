// Independent direct-light implementation of glTF metallic-roughness (GGX,
// Smith, Schlick) and legacy normal/specular maps. All work is browser local.
// This is not a full Firestorm IBL/EEP or shadow renderer.
import {materialAlphaWGSL} from './materials.mjs';
export const LIT_STRIDE=14;
export function mapSlots(m){
 return [m.normal,m.kind==='pbr'?m.metallicRoughness:m.specular,m.kind==='pbr'?m.occlusion:null,m.kind==='pbr'?m.emissive:null].map((map,i)=>({map,key:map?.id?(i===3?'':'data:')+map.id:''}));
}
export function materialUniform(m,policy,flags,fullbright=false){
 const pbr=m.kind==='pbr',a=[];
 a.push(pbr?1:0,policy.mode,policy.cutoff,fullbright&&!pbr?1:0);
 a.push(m.metallic??0,m.roughness??1,m.normalScale??1,m.occlusionStrength??1);
 a.push(...(m.specularColor??[1,1,1]).slice(0,3),m.specularExponent??0);
 a.push(m.environment??0,pbr&&!m.doubleSided?0:1,0,0);
 a.push(...(m.emissiveFactor??[0,0,0]),0);
 a.push(...flags.map(Boolean).map(Number));
 for(const {map} of mapSlots(m)){
  a.push(...(map?.scale??[1,1]),...(map?.offset??[0,0]));
  a.push(Math.cos(map?.rotation??0),Math.sin(map?.rotation??0),0,0);
 }
 return new Float32Array(a);
}
export const litSurfaceWGSL=materialAlphaWGSL+`
struct Camera{viewProjection:mat4x4f};
struct Env{forward:vec4f,right:vec4f,up:vec4f,eye:vec4f,horizon:vec4f,zenith:vec4f,sun:vec4f,water:vec4f};
struct Material{policy:vec4f,factors:vec4f,spec:vec4f,extra:vec4f,emission:vec4f,flags:vec4f,transforms:array<vec4f,8>};
@group(0) @binding(0) var<uniform> camera:Camera;
@group(1) @binding(0) var smp:sampler;
@group(1) @binding(1) var baseTex:texture_2d<f32>;
@group(1) @binding(2) var normTex:texture_2d<f32>;
@group(1) @binding(3) var ormTex:texture_2d<f32>;
@group(1) @binding(4) var occTex:texture_2d<f32>;
@group(1) @binding(5) var emitTex:texture_2d<f32>;
@group(2) @binding(0) var<uniform> mat:Material;
@group(3) @binding(0) var<uniform> env:Env;
struct V{@builtin(position) pos:vec4f,@location(0) tint:vec4f,@location(1) baseUV:vec2f,@location(2) world:vec3f,@location(3) normal:vec3f,@location(4) uv:vec2f};
@vertex fn vs(@location(0) p:vec3f,@location(1) tint:vec4f,@location(2) baseUV:vec2f,@location(3) normal:vec3f,@location(4) uv:vec2f)->V{
 var o:V;o.pos=camera.viewProjection*vec4f(p,1);o.tint=tint;o.baseUV=baseUV;o.world=p;o.normal=normal;o.uv=uv;return o;
}
fn safeNormal(v:vec3f,fallback:vec3f)->vec3f{
 let d=dot(v,v);if(d>1e-14){return v*inverseSqrt(d);}return fallback;
}
fn mapUV(uv:vec2f,slot:u32)->vec2f{
 let t=mat.transforms[slot*2u];let r=mat.transforms[slot*2u+1u];
 if(mat.policy.x==1.0){
  let p=vec2f(uv.x,1.0-uv.y)*t.xy;
  return vec2f(p.x*r.x-p.y*r.y,p.x*r.y+p.y*r.x)+t.zw;
 }
 let p=uv-vec2f(.5);
 let q=vec2f(p.x*r.x+p.y*r.y,-p.x*r.y+p.y*r.x)*t.xy+vec2f(.5)+t.zw;
 return vec2f(q.x,1.0-q.y);
}
fn linearToSRGB(c0:vec3f)->vec3f{
 let c=max(c0,vec3f(0));return select(12.92*c,1.055*pow(c,vec3f(1.0/2.4))-vec3f(.055),c>vec3f(.0031308));
}
fn surface(i:V,front:bool)->vec4f{
 let base=textureSample(baseTex,smp,i.baseUV);let albedo=base.rgb*i.tint.rgb;
 let nuv=mapUV(i.uv,0u);
 let nm=textureSample(normTex,smp,nuv);
 let orm=textureSample(ormTex,smp,mapUV(i.uv,1u));
 let occ=textureSample(occTex,smp,mapUV(i.uv,2u));
 let emit=textureSample(emitTex,smp,mapUV(i.uv,3u));
 let dp1=dpdx(i.world);let dp2=dpdy(i.world);let du1=dpdx(nuv);let du2=dpdy(nuv);
 let n0=safeNormal(i.normal,vec3f(0,1,0));var n=select(-n0,n0,front);
 let det=du1.x*du2.y-du1.y*du2.x;
 if(mat.flags.x==1.0&&abs(det)>1e-10){
  let t0=(dp1*du2.y-dp2*du1.y)/det;
  let b0=(dp2*du1.x-dp1*du2.x)/det;
  let tangent=safeNormal(t0-n*dot(n,t0),vec3f(1,0,0));
  let bitangent=safeNormal(cross(n,tangent),vec3f(0,0,1))*select(-1.0,1.0,dot(cross(n,tangent),b0)>=0.0);
  let xyz=nm.rgb*2.0-vec3f(1);
  n=safeNormal(tangent*xyz.x*mat.factors.z+bitangent*xyz.y*mat.factors.z+n*xyz.z,n);
 }
 let v=safeNormal(env.eye.xyz-i.world,vec3f(0,0,1));let l=safeNormal(env.sun.xyz,vec3f(0,1,0));
 let h=safeNormal(v+l,n);
 let nl=max(dot(n,l),0.0);let nv=max(dot(n,v),.001);let nh=max(dot(n,h),0.0);let vh=max(dot(v,h),0.0);
 let sunlight=vec3f(1.0,.95,.85)*max(.18,env.sun.w);
 let sky=mix(env.horizon.rgb,env.zenith.rgb,clamp(n.y*.5+.5,0.0,1.0));
 // Hemispherical ambient approximation. No reflection probe/cubemap yet.
 let ambient=vec3f(.10)+sky*.25;
 var rgb:vec3f;
 if(mat.policy.x==1.0){
  let metal=clamp(mat.factors.x*select(1.0,orm.b,mat.flags.y==1.0),0.0,1.0);
  let rough=clamp(mat.factors.y*select(1.0,orm.g,mat.flags.y==1.0),.045,1.0);
  let ao=mix(1.0,select(1.0,occ.r,mat.flags.z==1.0),mat.factors.w);
  let f0=mix(vec3f(.04),albedo,metal);
  let fresnel=f0+(vec3f(1)-f0)*pow(1.0-vh,5.0);
  let a2=rough*rough*rough*rough;let denom=nh*nh*(a2-1.0)+1.0;
  let distribution=a2/max(3.14159265*denom*denom,1e-6);
  let gv=nl*sqrt(nv*nv*(1.0-a2)+a2);let gl=nv*sqrt(nl*nl*(1.0-a2)+a2);
  let visibility=.5/max(gv+gl,1e-5);
  let diffuse=(vec3f(1)-fresnel)*(1.0-metal)*albedo/3.14159265;
  rgb=(diffuse+distribution*visibility*fresnel)*sunlight*nl
      +(albedo*(1.0-metal)+f0*.5)*ambient*ao
      +mat.emission.rgb*select(vec3f(1),emit.rgb,mat.flags.w==1.0);
 }else{
  let specMap=select(vec3f(0),orm.rgb,mat.flags.y==1.0);
  let gloss=clamp(mat.spec.w*nm.a,0.0,1.0);
  let highlight=pow(nh,mix(4.0,128.0,gloss))*nl;
  rgb=albedo*(ambient+sunlight*nl*.8)+specMap*mat.spec.rgb*highlight*sunlight;
  if(mat.policy.w==1.0){rgb=albedo;}
  if(mat.policy.y==4.0){rgb=mix(rgb,albedo,base.a);}
 }
 let alpha=surfaceAlpha(mat.policy.y,mat.policy.z,base.a,i.tint.a);
 if(mat.policy.x==1.0&&mat.extra.y==0.0&&!front){return vec4f(0);}
 return vec4f(linearToSRGB(rgb),alpha);
}
@fragment fn fs(i:V,@builtin(front_facing) front:bool)->@location(0) vec4f{
 let t=surface(i,front);if(t.a<.995){discard;}return vec4f(t.rgb,1);
}
struct TransOut{@location(0) accum:vec4f,@location(1) reveal:vec4f};
@fragment fn fsTrans(i:V,@builtin(front_facing) front:bool)->TransOut{
 let t=surface(i,front);if(t.a<.02||t.a>=.995){discard;}
 let w=clamp(t.a*8.0+.01,.01,8.0)*clamp(pow(1.0-i.pos.z*.9,3.0)*100.0,.01,10.0);
 var o:TransOut;o.accum=vec4f(t.rgb*t.a*w,t.a*w);o.reveal=vec4f(t.a);return o;
}
`;
