//! Browser-portable scene primitives. No OS, networking or GPU dependencies.
//! Positions and RGB colours are interleaved as six f32 values per vertex.

const fn terrain_height(x: f32, z: f32) -> f32 {
    (x * x + z * z) * 0.012 - 0.32
}

const GRID: usize = 16;
const TERRAIN_VERTICES: usize = GRID * GRID * 6;
const BOX_VERTICES: usize = 36;
const VERTEX_COUNT: usize = TERRAIN_VERTICES + BOX_VERTICES;
const FLOAT_COUNT: usize = VERTEX_COUNT * 6;

const fn put(out: &mut [f32; FLOAT_COUNT], n: usize, p: [f32; 3], c: [f32; 3]) {
    let i = n * 6;
    out[i] = p[0];
    out[i + 1] = p[1];
    out[i + 2] = p[2];
    out[i + 3] = c[0];
    out[i + 4] = c[1];
    out[i + 5] = c[2];
}

const fn make_scene() -> [f32; FLOAT_COUNT] {
    let mut out = [0.; FLOAT_COUNT];
    let mut i = 0;
    while i < GRID {
        let mut j = 0;
        while j < GRID {
            let x = i as f32 - 8.;
            let z = j as f32 - 8.;
            let p = [
                [x, terrain_height(x, z), z],
                [x, terrain_height(x, z + 1.), z + 1.],
                [x + 1., terrain_height(x + 1., z + 1.), z + 1.],
                [x + 1., terrain_height(x + 1., z), z],
            ];
            let indices = [0, 1, 2, 0, 2, 3];
            let shade = if (i + j) % 2 == 0 { 0.95 } else { 1. };
            let mut k = 0;
            while k < 6 {
                put(&mut out, (i * GRID + j) * 6 + k, p[indices[k]],
                    [0.23 * shade, 0.42 * shade, 0.37 * shade]);
                k += 1;
            }
            j += 1;
        }
        i += 1;
    }
    let corners = [
        [-1., 0., -1.], [1., 0., -1.], [1., 2., -1.], [-1., 2., -1.],
        [-1., 0., 1.], [1., 0., 1.], [1., 2., 1.], [-1., 2., 1.],
    ];
    let faces = [
        [0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3],
        [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4],
    ];
    let colours = [
        [0.72, 0.25, 0.38], [0.89, 0.35, 0.50], [0.60, 0.19, 0.35],
        [0.82, 0.31, 0.44], [1., 0.60, 0.63], [0.45, 0.15, 0.27],
    ];
    let indices = [0, 1, 2, 0, 2, 3];
    let mut f = 0;
    while f < 6 {
        let mut k = 0;
        while k < 6 {
            put(&mut out, TERRAIN_VERTICES + f * 6 + k,
                corners[faces[f][indices[k]]], colours[f]);
            k += 1;
        }
        f += 1;
    }
    out
}

static SCENE: [f32; FLOAT_COUNT] = make_scene();

#[no_mangle]
pub extern "C" fn scene_ptr() -> *const f32 { SCENE.as_ptr() }

#[no_mangle]
pub extern "C" fn scene_vertex_count() -> usize { VERTEX_COUNT }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scene_has_complete_triangles_and_finite_values() {
        assert_eq!(scene_vertex_count(), 1572);
        assert_eq!(SCENE.len(), VERTEX_COUNT * 6);
        assert!(SCENE.iter().all(|v| v.is_finite()));
        assert!(SCENE.chunks_exact(6).all(|v| v[3..].iter().all(|c| (0.0..=1.0).contains(c))));
    }
    #[test]
    fn exported_pointer_is_scene_storage() {
        assert_eq!(scene_ptr(), SCENE.as_ptr());
    }
}
