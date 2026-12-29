// Surface alpha policy: 0 = old TE/default, 1 = legacy no alpha,
// 2 = legacy blend, 3 = legacy mask, 4 = legacy emissive mask (opacity only),
// 5 = glTF OPAQUE, 6 = glTF MASK, 7 = glTF BLEND.
// Same WGSL is exercised by the browser shader fixture.
export const materialAlphaWGSL = `
fn surfaceAlpha(mode:f32,cutoff:f32,sampleAlpha:f32,tintAlpha:f32)->f32{
 if(mode==5.0){return 1.0;}
 if(mode==1.0||mode==4.0){return tintAlpha;}
 if(mode==3.0){if(sampleAlpha<cutoff){return 0.0;}return tintAlpha;}
 let combined=sampleAlpha*tintAlpha;
 if(mode==6.0){return select(0.0,1.0,combined>=cutoff);}
 return combined;
}
`;
export function alphaPolicy(material){
 if(!material)return {mode:0,cutoff:0};
 return {mode:material.kind==='legacy'?[1,2,3,4][material.mode]:({OPAQUE:5,MASK:6,BLEND:7})[material.mode],cutoff:material.cutoff};
}
// glTF KHR_texture_transform uses top-left origin and offset + rotation *
// scale. The viewer's volume UVs are bottom-left; flip V before transforming.
export function pbrUV(u,v,map){
 const x=u*(map?.scale[0]??1),y=(1-v)*(map?.scale[1]??1),r=map?.rotation??0,c=Math.cos(r),s=Math.sin(r);
 return [x*c-y*s+(map?.offset[0]??0),x*s+y*c+(map?.offset[1]??0)];
}
export function textureHasBlend(mode){return mode===0||mode===2||mode===7;}

export const objectSurfaceWGSL=materialAlphaWGSL+`
    struct Camera { viewProjection: mat4x4<f32> }
    @group(0) @binding(0) var<uniform> camera: Camera;
    @group(1) @binding(0) var texSampler:sampler;
    @group(1) @binding(1) var tex:texture_2d<f32>;
    @group(2) @binding(0) var<uniform> alphaParams:vec4f;
    struct V { @builtin(position) pos:vec4f, @location(0) color:vec4f, @location(1) uv:vec2f }
    @vertex fn vs(@location(0) p:vec3f,@location(1) c:vec4f,@location(2) uv:vec2f)->V {
      var o:V;o.pos=camera.viewProjection*vec4f(p,1);o.color=c;o.uv=uv;return o;
    }
    fn surface(i:V)->vec4f{
      let texel=textureSample(tex,texSampler,i.uv);
      let t=texel*i.color;
      let c=max(t.rgb,vec3f(0));let srgb=select(12.92*c,1.055*pow(c,vec3f(1.0/2.4))-vec3f(.055),c>vec3f(.0031308));
      return vec4f(srgb,surfaceAlpha(alphaParams.x,alphaParams.y,texel.a,i.color.a));
    }
    @fragment fn fs(i:V)->@location(0) vec4f {
      let t=surface(i);if(t.a<0.995){discard;}return vec4f(t.rgb,1);
    }
    struct TransOut { @location(0) accum:vec4f, @location(1) reveal:vec4f }
    @fragment fn fsTrans(i:V)->TransOut {
      let t=surface(i);if(t.a<0.02||t.a>=0.995){discard;}
      let w=clamp(t.a*8.0+0.01,0.01,8.0)*clamp(pow(1.0-i.pos.z*0.9,3.0)*100.0,0.01,10.0);
      var o:TransOut;o.accum=vec4f(t.rgb*t.a*w,t.a*w);o.reveal=vec4f(t.a);return o;
    }`;
