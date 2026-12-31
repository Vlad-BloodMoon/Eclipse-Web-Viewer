//! Browser-local OpenSimulator terrain decoding and mesh generation.
mod terrain_protocol;
// Imported GPL-3.0-or-later Aurora/LLVolume primitives (see NOTICE.md).
#[allow(dead_code)] mod params;
#[allow(dead_code)] mod pack;
#[allow(dead_code)] mod volume;
#[allow(dead_code)] mod sculpt;
#[allow(dead_code)] mod flexible;
#[allow(dead_code)] mod extra;
mod prim_bridge;

use std::cell::RefCell;

const MAX_REGION: usize = 2048;
const MAX_INPUT: usize = MAX_REGION * MAX_REGION * 4;
const MAX_GRID: usize = 256;

#[derive(Default)]
struct Scene {
    input: Vec<u8>,
    vertices: Vec<f32>,
    width: usize,
    height: usize,
    min: f32,
    max: f32,
}

#[derive(Default)]
struct LiveTerrain { width:usize, height:usize, samples:Vec<f32>, received:usize }
thread_local! {
    static SCENE: RefCell<Scene> = RefCell::new(Scene::default());
    static LIVE: RefCell<LiveTerrain> = RefCell::new(LiveTerrain::default());
}

fn valid_height(h: f32) -> bool { h.is_finite() && (-4096.0..=4096.0).contains(&h) }

fn sample_axis(size: usize, min_step: usize) -> Vec<usize> {
    let step = (size - 1).div_ceil(MAX_GRID - 1).max(min_step);
    let mut values: Vec<_> = (0..size-1).step_by(step).collect();
    values.push(size - 1);
    values
}

fn build_mesh(heights: &[f32], width: usize, height: usize) -> Option<Scene> {
    build_mesh_inner(heights,width,height,false,1)
}

fn build_mesh_inner(heights: &[f32], width: usize, height: usize, partial: bool, min_step: usize) -> Option<Scene> {
    if width < 2 || height < 2 || width > MAX_REGION || height > MAX_REGION
        || heights.len() != width.checked_mul(height)? || !heights.iter().copied().all(|h| valid_height(h) || partial && h.is_nan()) {
        return None;
    }
    let min = heights.iter().copied().filter(|h|h.is_finite()).fold(f32::INFINITY, f32::min);
    let max = heights.iter().copied().filter(|h|h.is_finite()).fold(f32::NEG_INFINITY, f32::max);
    if !min.is_finite() || !max.is_finite() { return None; }
    let xs = sample_axis(width,min_step);
    let ys = sample_axis(height,min_step);
    let mut vertices = Vec::with_capacity((xs.len()-1)*(ys.len()-1)*6*6);
    let scale = (max-min).max(1.0);
    let sample = |x: usize,y: usize| heights[y*width+x];
    let vertex = |x: usize, y: usize| {
        let h=sample(x,y);
        let x0=x.saturating_sub(1); let x1=(x+1).min(width-1);
        let y0=y.saturating_sub(1); let y1=(y+1).min(height-1);
        let safe=|a,b| {let v=sample(a,b);if v.is_finite(){v}else{h}};
        let dx=(safe(x1,y)-safe(x0,y))/(x1-x0) as f32;
        let dy=(safe(x,y1)-safe(x,y0))/(y1-y0) as f32;
        let norm=(dx*dx+dy*dy+1.0).sqrt();
        let shade=(0.45+0.55*((-dx*0.35+0.82-dy*0.44)/norm).max(0.0)).min(1.0);
        let t=((h-min)/scale).clamp(0.0,1.0);
        // A neutral elevation palette, not the region's actual land textures.
        let low=[0.25,0.44,0.34]; let high=[0.64,0.61,0.47];
        [
            x as f32-(width-1) as f32/2.0, h, (height-1) as f32/2.0-y as f32,
            (low[0]+(high[0]-low[0])*t)*shade,
            (low[1]+(high[1]-low[1])*t)*shade,
            (low[2]+(high[2]-low[2])*t)*shade,
        ]
    };
    for y in ys.windows(2) {
        for x in xs.windows(2) {
            let corners=[(x[0],y[0]),(x[1],y[0]),(x[1],y[1]),(x[0],y[1])];
            if corners.iter().any(|&(a,b)| !sample(a,b).is_finite()) { continue; }
            for i in [0,1,2,0,2,3] {
                let (a,b)=corners[i];
                vertices.extend_from_slice(&vertex(a,b));
            }
        }
    }
    if vertices.is_empty() {return None;}
    Some(Scene { vertices,width,height,min,max,..Scene::default() })
}

fn decode_r32(bytes: &[u8], width: usize, height: usize) -> Option<Scene> {
    if width < 256 || height < 256 || width % 256 != 0 || height % 256 != 0
        || width > MAX_REGION || height > MAX_REGION
        || bytes.len()!=width.checked_mul(height)?.checked_mul(4)? { return None; }
    let heights:Vec<_>=bytes.chunks_exact(4).map(|p|f32::from_le_bytes([p[0],p[1],p[2],p[3]])).collect();
    build_mesh(&heights,width,height)
}

// Synthetic protocol fixture, not a capture of a live region. Uses the real
// LayerData patch format; one group header followed by one 16x16 patch.
fn fixture_segment(x: u32,y: u32,altitude:f32) -> Vec<u8> {
    let mut bits=Vec::new();
    let mut put=|value:u32,n:u32| {
        for byte in 0..n.div_ceil(8) {
            let count=(n-byte*8).min(8);
            for bit in (0..count).rev() { bits.push(((value>>(byte*8+bit))&1) as u8); }
        }
    };
    put(264,16); put(16,8); put(b'L' as u32,8);
    put(0x11,8); put(altitude.to_bits(),32); put(16,16); put((x<<5)|y,10);
    put(0,1); // zero DC coefficient
    put(3,2); put(0,1); put(5,3); // positive first AC coefficient
    put(2,2); // end of coefficients (10)
    put(97,8);
    let mut bytes=vec![0;bits.len().div_ceil(8)];
    for (i,b) in bits.into_iter().enumerate(){bytes[i/8]|=b<<(7-i%8);}
    bytes
}

fn protocol_fixture() -> Option<Scene> {
    let width=64;
    let mut heights=vec![f32::NAN;width*width];
    for y in 0..4 {
        for x in 0..4 {
            let altitude=18.0+((x*3+y*5) as f32)*0.4;
            let data=fixture_segment(x,y,altitude);
            let mut patches=terrain_protocol::decode_land_layer(b'L',&data);
            let p=patches.pop()?;
            if !patches.is_empty() || p.x!=x || p.y!=y || p.size!=16 || p.heights.len()!=256 {return None;}
            for row in 0..16 {
                let start=(y as usize*16+row)*width+x as usize*16;
                heights[start..start+16].copy_from_slice(&p.heights[row*16..row*16+16]);
            }
        }
    }
    build_mesh(&heights,width,width)
}

fn replace(scene: Scene) -> usize {
    let count=scene.vertices.len()/6;
    SCENE.with(|current| *current.borrow_mut()=scene);
    count
}

#[no_mangle]
pub extern "C" fn scene_load_fixture() -> usize {
    protocol_fixture().map_or(0,replace)
}

/// JS allocates input, copies bytes into WASM memory, then calls load_r32.
/// All calls are synchronous on the browser main thread.
#[no_mangle]
pub extern "C" fn terrain_prepare_input(len: usize) -> *mut u8 {
    if len==0 || len>MAX_INPUT { return std::ptr::null_mut(); }
    SCENE.with(|s| {
        let mut s=s.borrow_mut(); s.input.resize(len,0); s.input.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn terrain_load_r32(width: usize,height: usize) -> usize {
    let result=SCENE.with(|s| {
        let mut s=s.borrow_mut();
        let input=std::mem::take(&mut s.input);
        decode_r32(&input,width,height)
    });
    result.map_or(0,replace)
}
#[no_mangle]
pub extern "C" fn scene_ptr() -> *const f32 { SCENE.with(|s| s.borrow().vertices.as_ptr()) }
#[no_mangle]
pub extern "C" fn scene_vertex_count() -> usize { SCENE.with(|s| s.borrow().vertices.len()/6) }
#[no_mangle]
pub extern "C" fn scene_width() -> usize { SCENE.with(|s| s.borrow().width) }
#[no_mangle]
pub extern "C" fn scene_height() -> usize { SCENE.with(|s| s.borrow().height) }
#[no_mangle]
pub extern "C" fn scene_min_height() -> f32 { SCENE.with(|s| s.borrow().min) }
#[no_mangle]
pub extern "C" fn scene_max_height() -> f32 { SCENE.with(|s| s.borrow().max) }


/// Begin a fresh region; missing samples are never displayed as false terrain.
#[no_mangle]
pub extern "C" fn live_terrain_begin(width:usize,height:usize)->usize {
    if width<256 || height<256 || width>MAX_REGION || height>MAX_REGION || width%256!=0 || height%256!=0 {return 0;}
    LIVE.with(|state| *state.borrow_mut()=LiveTerrain{width,height,samples:vec![f32::NAN;width*height],received:0});
    1
}
#[no_mangle]
pub extern "C" fn live_terrain_push(layer:u8)->usize {
    let input=SCENE.with(|s|std::mem::take(&mut s.borrow_mut().input));
    if input.len()>65536 {return 0;}
    let patches=terrain_protocol::decode_land_layer(layer,&input);
    LIVE.with(|state| {
        let mut s=state.borrow_mut();
        let mut accepted=0;
        for p in patches {
            let size=p.size as usize;
            let x=p.x as usize*size; let y=p.y as usize*size;
            if x+size>s.width || y+size>s.height || p.heights.len()!=size*size || !p.heights.iter().copied().all(valid_height) {continue;}
            for row in 0..size {for col in 0..size {
                let i=(y+row)*s.width+x+col;
                if s.samples[i].is_nan(){s.received+=1;}
                s.samples[i]=p.heights[row*size+col];
            }}
            accepted+=1;
        }
        accepted
    })
}
#[no_mangle]
pub extern "C" fn live_terrain_received()->usize {LIVE.with(|s|s.borrow().received)}
#[no_mangle]
pub extern "C" fn live_terrain_rebuild()->usize { live_terrain_rebuild_lod(1) }

/// Neighbor LOD uses the same decoded samples and preserves the region edges.
#[no_mangle]
pub extern "C" fn live_terrain_rebuild_lod(step:usize)->usize {
    if !matches!(step,1|2|4|8|16){return 0;}
    let scene=LIVE.with(|s|{
        let s=s.borrow();
        build_mesh_inner(&s.samples,s.width,s.height,true,step)
    });
    scene.map_or(0,replace)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixture_runs_real_decoder_and_has_nonflat_elevation() {
        let scene=protocol_fixture().unwrap();
        assert_eq!((scene.width,scene.height),(64,64));
        assert_eq!(scene.vertices.len(),63*63*6*6);
        assert!(scene.max>scene.min);
        assert!(scene.vertices.iter().all(|v|v.is_finite()));
        let patch=terrain_protocol::decode_land_layer(b'L',&fixture_segment(2,3,20.0));
        assert_eq!((patch[0].x,patch[0].y),(2,3));
        assert!(patch[0].heights.iter().any(|h|(*h-patch[0].heights[0]).abs()>0.01));
    }
    #[test]
    fn r32_dimensions_heights_orientation_and_limits() {
        let mut bytes=vec![0u8;256*512*4];
        for y in 0..512 {for x in 0..256 {
            let h=(x+y) as f32*0.1;
            bytes[(y*256+x)*4..(y*256+x+1)*4].copy_from_slice(&h.to_le_bytes());
        }}
        let scene=decode_r32(&bytes,256,512).unwrap();
        assert_eq!((scene.width,scene.height),(256,512));
        assert_eq!(scene.min,0.0);
        assert!((scene.max-76.6).abs()<0.01);
        assert_eq!(&scene.vertices[..3],&[-127.5,0.0,255.5]);
        assert!(scene.vertices.chunks_exact(6).any(|p|p[0]==127.5 && p[2]==-255.5));
        assert!(scene.vertices.len()<=255*255*6*6);
        assert!(decode_r32(&bytes[..100],256,512).is_none());
        assert!(decode_r32(&bytes,128,1024).is_none());
        bytes[..4].copy_from_slice(&f32::NAN.to_le_bytes());
        assert!(decode_r32(&bytes,256,512).is_none());
    }
    #[test]
    fn live_packets_stitch_without_fabricating_missing_heights() {
        assert_eq!(live_terrain_begin(256,256),1);
        let fixture=fixture_segment(0,0,20.);
        let ptr=terrain_prepare_input(fixture.len());
        // SAFETY: this test owns the calling thread and copies exactly the allocated input.
        unsafe {std::ptr::copy_nonoverlapping(fixture.as_ptr(),ptr,fixture.len());}
        assert_eq!(live_terrain_push(b'L'),1);
        assert_eq!(live_terrain_received(),256);
        assert_eq!(live_terrain_rebuild(),15*15*6);
        assert_eq!(scene_width(),256);
        assert_eq!(scene_height(),256);
        let ptr=terrain_prepare_input(fixture.len());
        unsafe {std::ptr::copy_nonoverlapping(fixture.as_ptr(),ptr,fixture.len());}
        assert_eq!(live_terrain_push(b'L'),1);
        assert_eq!(live_terrain_received(),256);
    }
    #[test]
    fn neighbor_lod_reuses_real_decoded_samples() {
        assert_eq!(live_terrain_begin(256,256),1);
        let fixture=fixture_segment(0,0,20.);
        let ptr=terrain_prepare_input(fixture.len());
        unsafe { std::ptr::copy_nonoverlapping(fixture.as_ptr(),ptr,fixture.len()); }
        assert_eq!(live_terrain_push(b'L'),1);
        assert_eq!(live_terrain_rebuild_lod(4),3*3*6);
        assert_eq!(live_terrain_received(),256);
        assert_eq!(live_terrain_rebuild_lod(3),0);
        assert_eq!(live_terrain_rebuild(),15*15*6);
    }
    #[test]
    fn input_is_bounded_and_invalid_import_keeps_current_scene() {
        let count=scene_load_fixture();
        assert!(count>0);
        assert!(terrain_prepare_input(MAX_INPUT+1).is_null());
        assert!(!terrain_prepare_input(4).is_null());
        assert_eq!(terrain_load_r32(256,256),0);
        assert_eq!(scene_vertex_count(),count);
    }
}


