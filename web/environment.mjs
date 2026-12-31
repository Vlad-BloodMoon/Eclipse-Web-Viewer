// Local, independent EEP renderer. The gateway supplies only bounded fields.
// Time is monotonic since the received phase, never additional grid polling.
export const ENV_BYTES=336;
export const ENV_WGSL='struct Env{forward:vec4f,right:vec4f,up:vec4f,eye:vec4f,horizon:vec4f,zenith:vec4f,sun:vec4f,water:vec4f,ambient:vec4f,sunlight:vec4f,moon:vec4f,atmosphere:vec4f,cloud:vec4f,cloudMotion:vec4f,waves:vec4f,waterParams:vec4f,cloudDensity:vec4f,cloudDetail:vec4f,optics:vec4f,celestial:vec4f,disc:vec4f};';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const phase=x=>((x%1)+1)%1;
const mix=(a,b,t)=>a+(b-a)*t;
const norm=v=>{const n=Math.hypot(...v);return n>1e-8?v.map(x=>x/n):[0,0,0,1];};
export function slerp(a,b,t){
 a=norm(a);b=norm(b);let dot=a.reduce((s,x,i)=>s+x*b[i],0);
 if(dot<0){b=b.map(x=>-x);dot=-dot;}
 if(dot>.9995)return norm(a.map((x,i)=>mix(x,b[i],t)));
 const angle=Math.acos(clamp(dot,-1,1)),den=Math.sin(angle);
 return a.map((x,i)=>(Math.sin((1-t)*angle)*x+Math.sin(t*angle)*b[i])/den);
}
export function sampleTrack(track,t){
 if(!track?.length)return {};
 if(track.length===1)return track[0][1];
 t=phase(t);let hi=track.findIndex(k=>k[0]>t);if(hi<0)hi=0;
 const a=track[(hi+track.length-1)%track.length],b=track[hi],width=phase(b[0]-a[0]);
 const f=width>0?clamp(phase(t-a[0])/width,0,1):0,out={};
 for(const k of new Set([...Object.keys(a[1]),...Object.keys(b[1])])){
  const x=a[1][k],y=b[1][k];
  if(x==null||y==null)out[k]=x??y;
  else if(k.endsWith('_rotation'))out[k]=slerp(x,y,f);
  else if(typeof x==='number'&&typeof y==='number')out[k]=mix(x,y,f);
  else if(Array.isArray(x)&&Array.isArray(y)&&x.length===y.length)out[k]=x.map((v,i)=>mix(v,y[i],f));
  else out[k]=f<.5?x:y;
 }
 return out;
}
export function sampleEnvironment(env,seconds=0,altitude=0,fixedPhase=null){
 if(!env?.cycle)return env??{};
 const {phase:p,length,tracks,altitudes}=env.cycle;
 const t=fixedPhase==null?phase(p+seconds/length):phase(fixedPhase);
 let track=1+altitudes.filter(a=>altitude>a).length;
 while(track>1&&!tracks[track]?.length)track--;
 return {...sampleTrack(tracks[0],t),...sampleTrack(tracks[track],t)};
}
const presetCache=new WeakMap();
export function presetPhase(env,mode,altitude=0){
 if(!env?.cycle||!['sunrise','midday','sunset','midnight'].includes(mode))return null;
 const cycle=env.cycle;
 let track=1+cycle.altitudes.filter(a=>altitude>a).length;
 while(track>1&&!cycle.tracks[track]?.length)track--;
 if(!cycle.tracks[track]?.length)return null;
 let values=presetCache.get(cycle);if(!values)presetCache.set(cycle,values=new Map());
 const key=track+':'+mode;if(values.has(key))return values.get(key);
 const sunY=p=>{const s=sampleTrack(cycle.tracks[track],p);return direction(s.sun_rotation,s.sun??[0,1,0])[1];};
 let best=0,score=-Infinity;
 for(let i=0;i<256;i++){
   const p=i/256,y=sunY(p),slope=sunY(phase(p+1/256))-sunY(phase(p-1/256));
   const wrongDirection=mode==='sunrise'?slope<=0:slope>=0;
   // At dawn/dusk prefer a horizon crossing of the requested direction.
   const candidate=mode==='midday'?y:mode==='midnight'?-y:-Math.abs(y)-(wrongDirection?2:0);
   if(candidate>score){best=p;score=candidate;}
 }
 values.set(key,best);return best;
}
export function localEnvironment(shared,defaultCycle,mode,seconds=0,altitude=0){
 const fixed=presetPhase(defaultCycle,mode,altitude);
 return fixed===null?sampleEnvironment(shared,seconds,altitude):sampleEnvironment(defaultCycle,0,altitude,fixed);
}
export function environmentAssets(env,seconds,altitude){
 const s=sampleEnvironment(env,seconds,altitude);
 return [...[s.cloud_id,s.normal_map].filter(Boolean).map(id=>({kind:'data',id})),...[s.sun_id,s.moon_id].filter(Boolean).map(id=>({kind:'texture',id}))];
}
export function direction(q,fallback){
 if(!q)return fallback;
 const [x,y,z,w]=norm(q);
 return [2*(x*x+w*w)-1,2*(x*z-y*w),-2*(x*y+z*w)];
}
const scalar=(v,d,min=0,max=1)=>Number.isFinite(v)?clamp(v,min,max):d;
const vec=(v,d,min=0,max=1)=>Array.isArray(v)&&v.length===d.length&&v.every(Number.isFinite)?v.map(x=>clamp(x,min,max)):d;
export function packEnvironment(s,view,seconds=0,cloudReady=false,waterReady=false,sunReady=false,moonReady=false,compatible=true){
 if(compatible&&s.compat_haze)s={...s,horizon:s.compat_horizon,density:s.compat_density,haze_horizon:s.compat_haze_horizon,haze_density:s.compat_haze_density};
 const sun=direction(s.sun_rotation,vec(s.sun,[0,.8,-.6],-1,1)),moon=direction(s.moon_rotation,sun.map(x=>-x));
 const sunOn=clamp(sun[1]*8+.2,0,1),moonOn=clamp(moon[1]*8,0,1);
 const brightness=scalar(s.moon_brightness,.5,0,1);
 return new Float32Array([...view,
  ...vec(s.horizon,compatible?[.52,.75,.86]:[.4954,.4954,.6399],0,4),scalar(s.haze_horizon,compatible?.15:.19,0,5),
  ...vec(s.density,compatible?[.18,.38,.68]:[.2447,.4487,.7599],0,4),scalar(s.haze_density,compatible?.12:.7,0,5),
  ...sun,sunOn,...vec(s.water,[.075,.29,.42]),scalar(s.water_fog_density,4,0,64),
  ...vec(s.ambient,compatible?[.20,.20,.20]:[.25,.25,.25],0,4),scalar(s.gamma,1,0,20),
  ...vec(s.sunlight,[1,.95,.85],0,4),scalar(s.sun_scale,1,.25,20),
  ...moon,moonOn*brightness,
  scalar(s.moon_scale,1,.25,20),scalar(s.star_brightness,0,0,500),scalar(s.density_multiplier,.0001,0,2),seconds%36000,
  ...vec(s.cloud_color,[.8,.8,.8],0,4),scalar(s.cloud_shadow,0),
  ...vec(s.cloud_scroll,[0,0],-50,50),scalar(s.cloud_scale,.42,0,4),cloudReady?1:0,
  ...vec(s.wave1,[1,1],-20,20),...vec(s.wave2,[1,-1],-20,20),
  scalar(s.fresnel_scale,.4,0,2),scalar(s.fresnel_offset,.2,0,1),scalar(s.normal_scale?.[0],1,0,8),waterReady?1:0,
  ...vec(s.cloud_density,[1,.526,1],-20,20),scalar(s.cloud_variance,0,0,1),
  ...vec(s.cloud_detail,[1,.526,1],-20,20),scalar(s.droplet_radius,80,5,1024),
  scalar(s.max_y,1605,1,10000),scalar(s.distance_multiplier,.8,0,1000),compatible?1:0,scalar(s.ice_level,0),
  sunReady?1:0,moonReady?1:0,scalar(s.glow?.[0],5,.01,100),scalar(s.glow?.[2],-.48,-10,10),
  brightness,moon[1]>=0?clamp(moon[1]*moon[1]*4,0,1):0,sun[1]>=0?1:0,0
 ]);
}
// Analytic ray/dome intersection in Eclipse coordinates (+X east, -Z north).
// Reference: Firestorm llvowlsky.cpp, lldrawpoolwlsky.cpp and llsettingssky.cpp.
// Keep the camera inside a unit sphere at y=.96, independent of world position.
export function cloudDomeUV(ray,scale){
 const length=Math.hypot(...ray);
 if(!length||!Number.isFinite(length)||!Number.isFinite(scale)||scale<.001)return null;
 const [x,y,z]=ray.map(v=>v/length),h=.96;
 const t=Math.sqrt(1-h*h+h*h*y*y)-h*y;
 return [.5+(.5*x*t-1)/scale,.5+.5*z*t/scale];
}
const domeWGSL=`
fn cloudDomeUV(ray:vec3f,scale:f32)->vec2f{
 let h=.96;
 let travel=sqrt(1.0-h*h+h*h*ray.y*ray.y)-h*ray.y;
 return vec2f(.5)+vec2f(.5*ray.x*travel-1.0,.5*ray.z*travel)/max(scale,.001);
}
`;
// Source-informed atmospheric scattering for the EEP path. The earlier
// Compatible gradient remains solely as an internal regression baseline.
// This is an independent bounded approximation of the skyF optical model,
// not a complete port of Firestorm's HDR/tonemap/rainbow/halo pipeline.
const atmosphereWGSL=`
fn eepSkyColor(ray:vec3f)->vec3f{
 // Intersect the reference sphere, then apply its local vertical bias.
 let h=.96;
 let travel=sqrt(1.0-h*h+h*h*ray.y*ray.y)-h*ray.y;
 let relative=ray*(travel*15000.0)+vec3f(0,50,0);
 let look=normalize(relative);
 let height=select(32000.0,env.optics.x,look.y>=0.0);
 let path=height/max(abs(look.y),.0001);
 let sunUp=env.sun.y>=0.0;
 let moonUp=env.moon.y>=0.0;
 let lightDir=select(select(vec3f(0,-1,0),env.moon.xyz,moonUp),env.sun.xyz,sunUp);
 let blue=max(env.zenith.rgb,vec3f(0));
 let haze=max(env.zenith.w,0.0);
 let extinction=max(blue+vec3f(haze),vec3f(.000001));
 let lightDepth=(blue+vec3f(haze*.25))*env.atmosphere.z*env.optics.x;
 let lit=env.sunlight.rgb*select(.7,1.0,sunUp)*exp(-lightDepth/max(.000001,max(look.y,0.0)+lightDir.y));
 let optical=exp(-extinction*(path*env.atmosphere.z));
 let directional=select(0.0,min(20.0,exp(clamp(log(max(.001,1.0-dot(look,lightDir))*env.celestial.z)*env.celestial.w,-20.0,3.0)))+.25,sunUp);
 let blueResponse=env.horizon.rgb*blue/extinction;
 let hazeResponse=vec3f(env.horizon.w*haze)/extinction;
 let ambient=env.ambient.rgb;
 let above=(blueResponse*(lit+ambient)+hazeResponse*(directional*lit+ambient))*(vec3f(1)-optical);
 let shaded=lit*(1.0-env.cloud.w);
 let underAmbient=ambient+max(vec3f(0),vec3f(1)-ambient)*env.cloud.w*.5;
 let below=blueResponse*(shaded+underAmbient)+hazeResponse*(directional*shaded+underAmbient);
 // The near-horizon contribution is dominated by the lower atmosphere.
 let lowerWeight=vec3f(1)-sqrt(sqrt(optical));
 return clamp(2.0*mix(above,below,lowerWeight),vec3f(0),vec3f(5));
}
fn skyColor(ray:vec3f)->vec3f{
 if(env.optics.z<.5){return eepSkyColor(ray);}
 let el=max(ray.y,0.0);
 let day=clamp(env.sun.w+.12+env.moon.w*.08,.05,1.0);
 let path=env.optics.x*env.optics.y/max(.035,el+.035);
 let extinction=max(env.zenith.rgb+vec3f(env.zenith.w),vec3f(.001));
 let scatter=vec3f(1)-exp(-extinction*env.atmosphere.z*path);
 let highSky=mix(env.zenith.rgb,env.horizon.rgb,.12);
 let hazeColor=env.horizon.rgb+vec3f(env.horizon.w*.22);
 return mix(mix(highSky,hazeColor,clamp(scatter,vec3f(0),vec3f(1))),mix(env.horizon.rgb,env.zenith.rgb,pow(el,.43+env.zenith.w)),env.optics.z)*day;
}
`;
export const skyWGSL=ENV_WGSL+domeWGSL+atmosphereWGSL+`
@group(0) @binding(0) var<uniform> env:Env;
@group(1) @binding(0) var smp:sampler;
@group(1) @binding(1) var cloudTex:texture_2d<f32>;
@group(1) @binding(2) var sunTex:texture_2d<f32>;
@group(1) @binding(3) var moonTex:texture_2d<f32>;
fn discUV(ray:vec3f,dir:vec3f,scale:f32,base:f32)->vec2f{
 let pole=select(vec3f(0,1,0),vec3f(0,0,1),abs(dir.y)>.98);
 let right=normalize(cross(dir,pole));let up=normalize(cross(right,dir));
 let horizon=1.0-dir.y;
 let size=base*scale*vec2f(1.0+.3*horizon,1.0+.2*horizon);
 let depth=max(.00001,dot(ray,dir));
 return vec2f(.5)+vec2f(dot(ray,right),-dot(ray,up))/(2.0*size*depth);
}
fn discInside(uv:vec2f,ray:vec3f,dir:vec3f)->f32{
 return select(0.0,1.0,all(uv>=vec2f(0))&&all(uv<=vec2f(1))&&dot(ray,dir)>0);
}
// Independent stable star field, driven by the simulator's brightness value.
// It is not a copy of the reference viewer's star positions.
fn starLight(ray:vec3f)->f32{
 if(env.atmosphere.y<=0.0||abs(ray.y)>.99999){return 0.0;}
 let uv=vec2f(atan2(ray.z,ray.x)/6.2831853+.5,asin(clamp(ray.y,-1.0,1.0))/3.14159265+.5);
 let grid=uv*vec2f(512,256);let cell=floor(grid);
 let seed=fract(sin(dot(cell,vec2f(127.1,311.7)))*43758.5453);
 let offset=vec2f(fract(seed*157.3),fract(seed*289.1))*.7+.15;
 let radius=length(fract(grid)-offset);
 let visibility=select(0.0,1.0,seed>.992&&ray.y>0.0);
 return visibility*(1.0-smoothstep(.04,.19,radius))*clamp(env.atmosphere.y/500.0,0.0,1.0);
}
struct V{@builtin(position) pos:vec4f,@location(0) ndc:vec2f};
@vertex fn vs(@builtin(vertex_index) n:u32)->V{
 let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
 var o:V;o.pos=vec4f(p[n],.99999,1);o.ndc=p[n];return o;
}
@fragment fn fs(i:V)->@location(0) vec4f{
 let ray=normalize(env.forward.xyz+env.right.xyz*i.ndc.x*env.forward.w*.57735+env.up.xyz*i.ndc.y*.57735);
 let el=max(ray.y,0.0);
 let day=clamp(env.sun.w+.12+env.moon.w*.08,.05,1.0);
 let path=env.optics.x*env.optics.y/max(.035,el+.035);
 let scatter=vec3f(1)-exp(-max(env.zenith.rgb+vec3f(env.zenith.w),vec3f(.001))*env.atmosphere.z*path);
 let hazeColor=env.horizon.rgb+vec3f(env.horizon.w*.22);
 let sky=skyColor(ray);
 let sa=clamp(dot(ray,env.sun.xyz),-1.0,1.0);
 let glow=env.sun.w*mix(clamp(pow(max(.002,(1.0-sa)*env.celestial.z),env.celestial.w)*.035,0.0,1.0),pow(max(sa,0.0),24.0)*.20+pow(max(sa,0.0),450.0/max(env.sunlight.w,.1))*.7,env.optics.z);
 let suv=discUV(ray,env.sun.xyz,env.sunlight.w,.05);
 let muv=discUV(ray,env.moon.xyz,env.atmosphere.x,.045);
 let sunImage=textureSample(sunTex,smp,clamp(suv,vec2f(0),vec2f(1)));
 let moonImage=textureSample(moonTex,smp,clamp(muv,vec2f(0),vec2f(1)));
 let sunMask=discInside(suv,ray,env.sun.xyz)*env.disc.z;
 let moonMask=discInside(muv,ray,env.moon.xyz)*env.disc.y;
 let sunAlpha=mix(1.0-smoothstep(.43,.5,length(suv-vec2f(.5))),sunImage.a,env.celestial.x)*sunMask;
 let moonAlpha=mix(1.0-smoothstep(.43,.5,length(muv-vec2f(.5))),moonImage.a,env.celestial.y)*moonMask;
 var background=sky+env.sunlight.rgb*glow*env.optics.z+vec3f(starLight(ray));
 background=mix(background,mix(env.sunlight.rgb,sunImage.rgb,env.celestial.x),sunAlpha);
 background=mix(background,mix(vec3f(.7,.78,1),moonImage.rgb,env.celestial.y)*env.disc.x,moonAlpha);
 // Both colour modes share the spherical projection. EEP scroll is
 // measured in hundredths of a texture unit per second, with horizontal reversal.
 let uv=cloudDomeUV(ray,env.cloudMotion.z);
 let scroll=env.cloudMotion.xy*vec2f(-.01,.01)*env.atmosphere.w;
 let coarse=textureSample(cloudTex,smp,uv+env.cloudDensity.xy+scroll).r;
 let detail=textureSample(cloudTex,smp,uv*16.0+env.cloudDetail.xy).r;
 let coverage=clamp(env.cloud.w+(coarse-.5)*.8+(detail-.5)*clamp(env.cloudDetail.z,0.0,2.0)*.35-env.cloudDensity.w*.12,0.0,1.0);
 let fade=smoothstep(0.0,.13,el)*env.cloudMotion.w*select(0.0,1.0,env.cloudMotion.z>.001);
 let clouds=smoothstep(.25,.55,coverage)*clamp(env.cloudDensity.z,0.0,1.0)*fade;
 let cloudLight=mix(env.cloud.rgb*(.45+day*.55),hazeColor*day,scatter*.6);
 let compatibleClouds=smoothstep(1.0-env.cloud.w-.1,1.0-env.cloud.w+.1,coarse)*env.cloud.w*fade;
 let col=mix(mix(background,cloudLight,clouds),mix(background,env.cloud.rgb*day,compatibleClouds),env.optics.z);
 return vec4f(clamp(col,vec3f(0),vec3f(1)),1);
}`;
export const waterWGSL=ENV_WGSL+atmosphereWGSL+`
struct Camera{viewProjection:mat4x4f};
@group(0) @binding(0) var<uniform> camera:Camera;
@group(1) @binding(0) var<uniform> env:Env;
@group(2) @binding(0) var smp:sampler;
@group(2) @binding(1) var normalTex:texture_2d<f32>;
struct V{@builtin(position) pos:vec4f,@location(0) world:vec3f,@location(1) @interpolate(flat) horizon:f32};
@vertex fn vs(@location(0) pos:vec3f,@location(1) horizon:f32)->V{var o:V;o.pos=camera.viewProjection*vec4f(pos,1);o.world=pos;o.horizon=horizon;return o;}
@fragment fn fs(i:V)->@location(0) vec4f{
 let view=normalize(env.eye.xyz-i.world);let d=distance(env.eye.xyz,i.world);
 let uv=i.world.xz*.08;let t=env.atmosphere.w*.025;
 let n1=textureSample(normalTex,smp,uv+env.waves.xy*t).xy*2.0-vec2f(1);
 let n2=textureSample(normalTex,smp,uv*.47+env.waves.zw*t).xy*2.0-vec2f(1);
 let ripples=(n1+n2)*env.waterParams.z*.12*env.waterParams.w*exp(-d/500.0);
 let n=normalize(vec3f(ripples.x,1,ripples.y));
 let fresnel=clamp(env.waterParams.y+env.waterParams.x*pow(1.0-clamp(abs(dot(view,n)),0.0,1.0),5.0),0.0,1.0);
 let day=clamp(env.sun.w+.12+env.moon.w*.08,.05,1.0);
 let reflected=reflect(-view,n);
 let sky=skyColor(reflected);
 let glint=pow(max(dot(reflected,env.sun.xyz),0.0),120.0)*env.sun.w*.75;
 let base=mix(env.water.rgb*day,sky,fresnel)+env.sunlight.rgb*glint;
 // The air haze follows the camera's azimuth, not a fixed east-facing sky.
 let fog=1.0-exp(-d*max(env.water.w,.1)*.00007);
 let air=skyColor(-view);
 // Fade the synthetic ocean only, before the edge of its geometry.
 // The actual region water remains at its simulator-defined level.
 let fade=1.0-i.horizon*smoothstep(3000.0,6500.0,d);
 return vec4f(clamp(mix(base,air,fog),vec3f(0),vec3f(1)),(.78+fresnel*.2)*fade);
}`;



