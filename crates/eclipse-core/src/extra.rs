// Original copyright notices of the code this file ports or follows, from the
// Second Life viewer and Firestorm sources (indra/):
//   llprimitive/llprimitive.cpp, newview/llviewerobject.cpp,
//   newview/llviewerobject.h
//     Copyright (C) 2010, Linden Research, Inc.
//     originally LGPL 2.1 only
// Firestorm's changes to these sources: Copyright (C) The Phoenix Firestorm
// Project, Inc. Translated to Rust and modified by the Aurora Viewer
// contributors from October 2026 on (dates in the Git history). LGPL 2.1 code
// is distributed here under GPL-3.0-or-later.
// See NOTICE.md.

// Eclipse extracts only FlexibleParams, for upstream flexible solver fixtures.
use glam::Vec3;
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FlexibleParams {
    pub softness: u8,
    pub tension: f32,
    pub air_friction: f32,
    pub gravity: f32,
    pub wind_sensitivity: f32,
    pub user_force: Vec3,
}


