//! Bounded browser-facing ABI for the imported Aurora/LLVolume mesher.
//! Input: 23 bytes of LLUDP shape fields, optionally top-down RGBA sculpt data.
//! Output f32 words: face count; per face ID, vertex count, index count,
//! positions (xyz), normals (xyz), UVs (st), then integer indices as f32.
//! JavaScript copies the output before another call or memory growth.
use std::cell::RefCell;
use crate::{params::{RawShape, SculptParams, LL_PCODE_PROFILE_MASK, LL_PCODE_HOLE_MASK}, volume::{self, VolumeMesh}, sculpt};

const SHAPE_BYTES: usize = 23;
const MAX_INPUT: usize = SHAPE_BYTES + 128*128*4;
const MAX_OUTPUT: usize = 2_000_000;
thread_local! {
    static INPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
}

fn read_shape(d: &[u8]) -> Option<RawShape> {
    if d.len() < SHAPE_BYTES { return None; }
    let u16_at = |i| u16::from_le_bytes([d[i], d[i+1]]);
    if !matches!(d[0] & 0xf0, 0x10|0x20|0x30|0x40|0x80)
        || d[1] & LL_PCODE_PROFILE_MASK > 5
        || !matches!(d[1] & LL_PCODE_HOLE_MASK, 0|0x10|0x20|0x30) { return None; }
    Some(RawShape {
        path_curve:d[0], profile_curve:d[1], path_begin:u16_at(2), path_end:u16_at(4),
        path_scale_x:d[6], path_scale_y:d[7], path_shear_x:d[8], path_shear_y:d[9],
        path_twist:d[10] as i8, path_twist_begin:d[11] as i8, path_radius_offset:d[12] as i8,
        path_taper_x:d[13] as i8, path_taper_y:d[14] as i8, path_revolutions:d[15],
        path_skew:d[16] as i8, profile_begin:u16_at(17), profile_end:u16_at(19), profile_hollow:u16_at(21),
    })
}

fn serialize(mesh: VolumeMesh) -> Option<Vec<f32>> {
    if mesh.faces.is_empty() || mesh.faces.len()>45 {return None;}
    let mut total=1usize;
    for face in &mesh.faces {
        let n=face.positions.len();
        if n>65535 || n!=face.normals.len() || n!=face.uvs.len()
            || face.indices.len()%3!=0 || face.indices.iter().any(|&i| i as usize>=n) {return None;}
        total=total.checked_add(3+n*8+face.indices.len())?;
        if total>MAX_OUTPUT {return None;}
    }
    let mut out=Vec::with_capacity(total);
    out.push(mesh.faces.len() as f32);
    for face in mesh.faces {
        out.extend([face.face_id as f32, face.positions.len() as f32, face.indices.len() as f32]);
        for p in face.positions {out.extend(p);}
        for n in face.normals {out.extend(n);}
        for uv in face.uvs {out.extend(uv);}
        out.extend(face.indices.into_iter().map(|x|x as f32));
    }
    if !out.iter().all(|v|v.is_finite()) {return None;}
    Some(out)
}

fn generate(data:&[u8], detail:u32, sculpt_type:u32, w:u32,h:u32)->Option<Vec<f32>> {
    let detail=*volume::DETAIL_SCALES.get(detail as usize)?;
    let mut p=read_shape(data)?.to_params();
    let mesh=if sculpt_type==256 {
        if data.len()!=SHAPE_BYTES || w!=0 || h!=0 {return None;}
        // Flexible paths use their rest shape until scene simulation is integrated.
        volume::generate_volume(&p,detail)
    } else {
        if sculpt_type>255 || !matches!(sculpt_type & 7,0..=4) || !(2..=128).contains(&w)
            || !(2..=128).contains(&h) || data.len()!=SHAPE_BYTES+(w*h*4) as usize {return None;}
        p.sculpt=Some(SculptParams{texture:[0;16],sculpt_type:sculpt_type as u8});
        let m=sculpt::generate_sculpt(&p,detail,w,h,4,&data[SHAPE_BYTES..]);
        // The upstream renderer produces a sphere on invalid maps; do not
        // silently count that as a loaded real sculpt in Eclipse.
        if m.grid_area<=0.0 || detail>1.0 && !(0.002..=384.0).contains(&m.surface_area) {return None;}
        m
    };
    serialize(mesh)
}

#[no_mangle]
pub extern "C" fn prim_prepare_input(len:usize)->*mut u8 {
    if !(SHAPE_BYTES..=MAX_INPUT).contains(&len) {return std::ptr::null_mut();}
    INPUT.with(|b|{let mut b=b.borrow_mut();b.resize(len,0);b.as_mut_ptr()})
}
#[no_mangle]
pub extern "C" fn prim_generate(detail:u32,sculpt_type:u32,w:u32,h:u32)->usize {
    let out=INPUT.with(|b|generate(&b.borrow(),detail,sculpt_type,w,h)).unwrap_or_default();
    OUTPUT.with(|b|{let mut b=b.borrow_mut();*b=out;b.len()})
}
#[no_mangle]
pub extern "C" fn prim_output_ptr()->*const f32 {OUTPUT.with(|b|b.borrow().as_ptr())}

#[cfg(test)]
mod tests {
    use super::*;
    fn raw(path:u8,profile:u8)->[u8;23]{
        let mut b=[0;23];b[0]=path;b[1]=profile;b[6]=100;b[7]=100;b
    }
    #[test] fn box_has_six_texture_faces() {
        let mesh=generate(&raw(0x10,1),3,256,0,0).unwrap();
        assert_eq!(mesh[0],6.0);
    }
    #[test] fn rejects_unknown_shape_and_bad_image() {
        assert!(generate(&raw(0xff,1),3,256,0,0).is_none());
        assert!(generate(&raw(0x10,1),4,256,0,0).is_none());
        assert!(generate(&raw(0x10,1),3,1,128,128).is_none());
        assert!(generate(&raw(0x10,1),3,5,0,0).is_none());
    }
    #[test] fn quantized_fields_sign_and_order() {
        let mut b=raw(0x20,0x21);
        b[10]=(-50i8) as u8;b[11]=33;b[15]=100;b[19]=0x20;b[20]=0x10;
        let s=read_shape(&b).unwrap();
        assert_eq!(s.path_twist,-50);assert_eq!(s.path_twist_begin,33);assert_eq!(s.path_revolutions,100);assert_eq!(s.profile_end,0x1020);
    }
}
