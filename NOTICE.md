# Notices

Eclipse Web Viewer includes a modified land-terrain decoder from Aurora Viewer,
Copyright © 2026 the Aurora Viewer contributors (authors in their Git history).

Source: [Aurora Viewer terrain.rs at 7077644ac363dd1e0d289d390a2fd17e0941f577](https://github.com/Aurora-Viewer/Aurora-Viewer/blob/7077644ac363dd1e0d289d390a2fd17e0941f577/crates/aurora-net/src/terrain.rs).
The file also matches Eclipse Viewer's reference terrain decoder at the time of import.
The upstream copyright notices are retained in terrain_protocol.rs. Modified
2026-12-28: land-only decoder, bounded input size and patch count, browser integration.

The original C++ sources are copyright Linden Research, Inc. (2010), with
Firestorm changes copyright The Phoenix Firestorm Project, Inc., including
Cinder Roxley's variable-region terrain patch work after nhede Core and
Revolution Smythe of the Angstrom Viewer. They were originally LGPL 2.1 only,
and the Aurora Rust port is distributed under GPL-3.0-or-later as permitted by
LGPL 2.1 section 3. This modified port is likewise GPL-3.0-or-later.
See LICENSE and the [upstream notices](https://github.com/Aurora-Viewer/Aurora-Viewer/blob/7077644ac363dd1e0d289d390a2fd17e0941f577/NOTICE.md).

Original sources: https://github.com/secondlife/viewer and
https://github.com/FirestormViewer/phoenix-firestorm.
Eclipse Web Viewer is independent and is not endorsed by those projects.
No artwork, avatars or region assets are imported from those viewers.

The R32 reader is an original implementation of the format documented by
[OpenSimulator RAW32.cs](https://github.com/opensim/opensim/blob/master/OpenSim/Region/CoreModules/World/Terrain/FileLoaders/RAW32.cs):
row-major little-endian 32-bit floating-point heights, no dimension header.

The local gateway LLUDP framing and message layout are independent Python implementations following the publicly available Firestorm/Second Life message templates and Aurora's packet framing reference. Original upstream copyright remains with its respective authors; no proprietary assets were copied.

World Alpha 4: independent CAPS and binary LLSD/mesh/TextureEntry readers follow protocol layouts documented in the public OpenSimulator `ScenePresence.cs` / `GetAssetsModule.cs`, Aurora `crates/aurora-assets/src/mesh.rs` and `crates/aurora-prim/src/te.rs`, and Firestorm message templates. The local Python JPEG2000 decoder uses Pillow (HPND) and its OpenJPEG dependency (BSD-2-Clause); their bundled distribution notices are retained by the Windows packaging. No grid asset is bundled or committed to the repository.

World Alpha 11: independent sculpt sampler and environment snapshot reader checked against public Firestorm `indra/llmath/llvolume.cpp` sculpt generation, `indra/llinventory/llsettingsdaycycle.cpp` and `llsettingswater.cpp`, and OpenSimulator `OpenSim/Framework/ViewerEnvironment.cs` / `Region/CoreModules/World/LightShare/EnvironmentModule.cs`. See links above. No proprietary artwork or full renderer was imported. LibreMetaverse (BSD-3-Clause, https://github.com/cinderblocks/libremetaverse) is reviewed as an upstream reference; integration of its libraries is not yet implemented.
