# Rendering references — World Alpha 12

These are source-code references used to identify protocol semantics, not a claim that the Firestorm renderer has been ported.

## Firestorm (public LGPL viewer sources)

- [LLPrimitive::packTEMessage / unpackTEMessage](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/llprimitive/llprimitive.cpp): per-face TextureEntry layout, inverted RGBA, repeats, offsets, rotation, packed bump/shiny/fullbright, media/texgen, glow and legacy material UUID. LLRenderMaterialParams::unpack reads count, face index, UUID for separately assigned PBR materials.
- [lltextureentry.h](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/llprimitive/lltextureentry.h): exact bit masks (bump 0x1f, fullbright bit 5, shiny bits 6–7; media bit 0, texgen bits 1–2).
- [llprimitive.h](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/llprimitive/llprimitive.h): PARAMS_RENDER_MATERIAL = 0x80.
- [LLProfile::generate, LLPath::generate, LLPath::genNGon](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/llmath/llvolume.cpp): profile + linear or circular path, hole types, profile/path cuts, face IDs, twist/shear/taper, revolutions and sculpt handling.
- [llface.cpp](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/newview/llface.cpp): face UV generation and texture transforms; compare face mapping, planar mapping and tangent frames before claiming material parity.

## LibreMetaverse

Reference revision [0467e399](https://github.com/cinderblocks/libremetaverse/tree/0467e399ed59c8b083f15e48ccf7562dccc1b4fe).
- [MeshFoundry.cs](https://github.com/cinderblocks/libremetaverse/blob/0467e399ed59c8b083f15e48ccf7562dccc1b4fe/LibreMetaverse.Rendering.MeshFoundry/MeshFoundry.cs), GeneratePrimMesh: construction data to profile, hole, path, LOD and faceted mesh; distinguishes line/flexible and circular paths, half-circle sphere mode.
- [PrimMesher.cs](https://github.com/cinderblocks/libremetaverse/blob/0467e399ed59c8b083f15e48ccf7562dccc1b4fe/PrimMesher/PrimMesher.cs): reusable meshing implementation. Evaluate direct client WASM port or compatible reuse with copyright and licence notices and reference fixtures. No copied source files in Alpha 12; independent JS implementation based on protocol semantics and geometry.

## Implementation and required tests

| Element | Alpha 12 |
|---|---|
| Diffuse texture vs tint | separate; white/null UUID is intentional color-only, opacity per face; display-space tint converted to linear before lighting |
| Bump, shiny, fullbright, texgen, glow | decoded; fullbright rendered; others diagnostic only |
| Legacy material | UUID decoded; actual material maps, alpha modes, specular and normal maps remain to implement |
| PBR | per-face asset assignment UUID decoded; fetch, glTF parsing, overrides and shading remain to implement |
| Straight paths | previous approximate geometry, UV/faces still need upstream fixture validation |
| Circular paths | basic closed undeformed torus, tube, ring and sphere with profile/path UVs; no cuts, hollow, shear, taper, radius offset, skew or extra revolutions yet; compare shape and face numbering against upstream |
| Unsupported shapes | counts by path/profile family for the next implementation pass |
| Textures | reserve GPU memory for 1536 textures, local adaptive dimensions and mipmaps; lower detail is preferable to a white missing texture. Upgrade/stream progressive LOD later. Alternate advertised CAPS once on 404 only, no bypass of denied permissions |

Next: implement full parametric mesh generator against upstream deterministic geometry fixtures (profile, face ordering, UVs and normals), then material fetch and render pipelines (legacy alpha modes, normal/specular maps, PBR). Capture real World info and graphics comparison at cold and warm cache. All geometry and GPU work remain local. Do not copy proprietary artwork or use sample scene assets to mask missing real grid data.


## Internal milestone: use the existing Rust LLVolume port

Rather than independently recreate the full mesher, import Aurora's already-portable GPL-3.0-or-later port of LLVolume from the pinned revision in NOTICE.md. This preserves the upstream profile/path sweep, face order, UVs, per-vertex normals, cuts, hollow, shear, taper, twist, radius, skew, revolutions and sculpt map topology/sampling. The bounded WASM bridge reuses RawShape's dequantization and returns indexed faces directly to the existing scene worker. A local LRU cache is bounded by bytes and entries; LOD depends on angular size and remaining triangle budget. Asset meshes also retain their authored normals. The live scene does not silently fall back to the old approximate JS mesher if the WASM fails. The old JS path remains for legacy unit fixtures/offline debugging.

The upstream flexible solver is included and reference-tested natively, but runtime wind, forces and simulation are not wired; flexible prims render their static rest geometry only. Full lighting/material pipelines, geometry parity in a real region, measured frame rate and asset failures remain separate acceptance criteria. No change to grid services.



## Internal milestone: legacy and PBR material transport and alpha

- OpenSimulator [MaterialsModule.RenderMaterialsPostCap](https://github.com/opensim/opensim/blob/master/OpenSim/Region/OptionalModules/Materials/MaterialsModule.cs): read-only POST with XML LLSD Zipped zlib-compressed binary LLSD UUID array, response array of ID/Material. Relay uses one bounded UUID per request (batching remains a performance task), validates the advertised endpoint and response envelope, client matches UUID and bounds decompression.
- [GetAssetsHandler](https://github.com/opensim/opensim/blob/master/OpenSim/Capabilities/Handlers/GetAssets/GetAssetsHandler.cs): ViewerAsset material_id maps to AssetType.Material; no guessed capability or external URL.
- Firestorm [llmaterial.cpp](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/llprimitive/llmaterial.cpp): per-map transform quantization 10000 and DiffuseAlphaMode/AlphaMaskCutoff; [llmaterialeditor.cpp](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/newview/llmaterialeditor.cpp): binary LLSD GLTF 2.0 envelope; [llgltfmateriallist.cpp](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/newview/llgltfmateriallist.cpp): versions, JSON asset and separate overrides. Independent implementation of the protocol, no upstream file copied.

Only base color linear factors, referenced base texture, glTF UV0 transform and OPAQUE/MASK/BLEND alpha reach rendering; legacy None/Mask/Blend use declared alpha mode instead of treating every texture as blended. Legacy emissive mask ignores texture alpha for opacity but emission lighting is NOT implemented. Normal/specular/ORM/emissive/occlusion values are parsed but not sampled yet, so this is not full PBR. PBR overrides (ObjectMaterial), double-sided semantics, non-binary PBR envelopes and physical lighting remain outstanding. Alpha rendering uses the existing approximate weighted transparency, with actual shader pixel readback fixture in CI; real region comparison still needed.


## Internal milestone: direct lit material pipeline

The new shader uses glTF metallic-roughness GGX/Smith/Schlick direct lighting, normal maps with UV derivatives and world normals, packed metallic (B) / roughness (G) / occlusion (R), emissive sRGB and distinct UNORM data textures. Legacy mapped specular and normal map use independent transforms, normal alpha affects gloss. Missing textures use neutral flags instead of pretending maps are loaded. The old renderer remains for faces without a resolved material. EEP sun and approximate hemispherical ambient are used, not true reflection probes, sky cubemaps, shadows or full environment fidelity. PBR overrides and exact legacy lighting/glow/bump/shiny remain open. See [RadeWeb and Web_3d upstream research](UPSTREAM-RESEARCH.md) for additional references, especially Klaatou's PBR slots and OAR overrides. No imported code or assets from these projects in this milestone.


### EEP — Alpha 14
- [Firestorm LLSettingsSky](https://github.com/FirestormViewer/phoenix-firestorm/blob/master/indra/llinventory/llsettingssky.cpp) : valeurs atmosphériques imbriquées dans legacy_haze, priorité des champs imbriqués ; UUID cloud/sun/moon.
- [Shaders deferred](https://github.com/FirestormViewer/phoenix-firestorm/tree/master/indra/newview/app_settings/shaders/class1/deferred) : skyF, cloudsV/cloudsF, sunDiscF, moonF ; échelles de nuages, deux couches de bruit et paramètres optiques. Implémentation WGSL indépendante, modèle simplifié, non-identique. Aucun shader tiers copié.
