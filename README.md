# Eclipse Web Viewer

**Alpha 23 — paquet vérifié, à installer pour recette** : [CI 52983161592](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52983161592) entièrement réussie (build et WebGPU, dont dense/Welcome, cache, commandes run/fly et caméra). Code exact `6fc7ad55fdb9e3fc435ff298e7ee2c306af163cb`. Artifact `eclipse-alpha23-bloodmoon-pilot`, ID `18337322310`. Alpha 22 reste installé jusqu'à confirmation. Alpha 23 cible mouvement/pose/caméra; eau non corrigée. Vérifier COMMIT.txt et SHA256SUMS avant installation.


**31 décembre 2026 — recette Alpha 22 partielle, lot interne Alpha 23 `dev/alpha23-motion`.** Château et meshes nettement améliorés, lune partagée visible, déplacement latéral involontaire corrigé. Non validés : caméra encore éloignée de l'ergonomie attendue, eau, marche lente/saccadée, course et vol. Cache chaud instantané constaté à Alpha 21; conserver ce résultat. Alpha 23 dissocie la pose locale du rebuild scène (750 ms), interpole uniquement les positions reçues, isole le marqueur local, envoie les flags de mouvement natifs et SetAlwaysRun, ajoute le vol avec montée/descente. Le simulateur reste autorité physique, ne pas imposer ubODE aux autres simulateurs. Tests locaux Python (40) et JS navigation/pose verts ; CI du candidat de livraison et recette réelle à faire. Camera : M/Echap, zoom vers première personne, pan, recentrage au déplacement. Candidat `dev/alpha23-pilot` à tester uniquement après CI verte. Ne pas livrer de paquet avant les validations. Eau fidèle (reflets/réfraction) et caméra avancée restent au backlog.


**Candidat de livraison Alpha 22 : `dev/alpha22-pilot`.** CI du lot combiné 52977396531 entièrement réussie. Fixture 199,2 Mio : 1,223 s première scène, 33,965 s totalité à froid, 2,560 s à chaud / 0 requête réseau. Ancien lot navigation : 35,562 s froid, 4,227 s chaud. Tests synthétiques sur Chromium logiciel, pas mesure de BloodMoon. 40 tests Python et suites JS, WebGPU lune et navigateur navigation/presets verts. Recette réelle encore ouverte. Alpha 22 installé selon retour de recette du mainteneur. Vérifier la CI du paquet et COMMIT.txt avant toute installation.

**Lot interne Alpha 22 :** [env/LOD/textures](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/blob/dev/alpha22-environment/ENVIRONMENT-ALPHA22.md), code `2dcd19fde98a9a02308632cd63507bafb8d8d09d`, [CI 52977396531](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52977396531). Navigation CI 52974578160 verte; lot combiné à vérifier. Alpha 21 reste installé. Cycle OpenSim par défaut authentique vérifié sur l'asset public, presets locaux, lune taille/alpha, diagnostic, hystérésis LOD et suppression requêtes texture sans gain. Tests Python/Node locaux verts ; GPU local indisponible (binaire Chromium absent), CI GPU requise. Aucun résultat de performance réelle encore.

A browser-native, open-source 3D viewer for OpenSimulator. The goal is to keep rendering, geometry decoding and asset processing on the user's device, not on grid infrastructure.

**Status: World Alpha 21 — live HTTPS pilot, installed on BloodMoon; partial visual acceptance.** Castle geometry now appears; warm-cache reconnection reported instantaneous. Cold textures, view-dependent deformation, camera/movement, EEP and real avatars remain open. Real login and client-side rendering work without installation. Mesh loading and LOD fidelity, shared EEP, avatars and full viewer functionality remain incomplete. See the [live handover](HANDOFF.md) for verified measurements and outstanding defects. GitHub Pages is an offline preview only.

**Project roadmap / handover:** start with [HANDOFF.md](HANDOFF.md), [TODO.md](TODO.md) and [AGENTS.md](AGENTS.md). Active branch: `dev/alpha21-pilot`, last installed code `cd0a489a05513af7aa3bb6e5e717afd041d6d328`, [successful CI 52971950503](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52971950503). Firestorm is the functional reference; Eclipse uses its own distinct implementation and interface. Only release after a coherent batch, verified CI and package.

## Build and run

Requires Rust stable, the wasm32-unknown-unknown target, Node.js (tests), and a browser with WebGPU support.

```sh
rustup target add wasm32-unknown-unknown
cargo test --manifest-path crates/eclipse-core/Cargo.toml
node scripts/test-math.mjs
bash scripts/build.sh
python3 -m http.server 8080 --directory dist
```

Open http://localhost:8080. Drag to orbit, scroll to zoom, and use arrow keys to pan; use Reset camera to restore the initial view. WebGPU requires a secure context (HTTPS or localhost). The GitHub Actions workflow compiles and checks the WASM exports and publishes a downloadable static-site artifact.

## Preview your own region

In the region simulator console, select the region and run `terrain save /tmp/eclipse-terrain.r32`. Copy the file to your computer and open it in the viewer. A square region is detected automatically; for a rectangular region supply its width in metres. Supports dimensions 256–2048 m in multiples of 256. Large regions are downsampled for rendering; elevations and region dimensions are preserved. Colours are illustrative: no land textures, objects, water or avatars are loaded. The file is never uploaded.

## Browser-hosted demo

After selecting **GitHub Actions** in Settings → Pages, the **Publish Web Prototype** workflow deploys on pushes to main or manually from the Actions tab. This publishes only the offline static demo; no OpenSimulator server is contacted.

## Architecture and maintenance

See [architecture and roadmap](docs/ARCHITECTURE.md). The project will track developments in Firestorm, Aurora Viewer, LibreMetaverse, OpenSimulator and WebGPU. Reference changes must be reviewed and adapted, not automatically merged. Code reused in the future must retain its copyright notices and compatible license.

The terrain decoder is imported from the public upstream Aurora revision identical to the Eclipse reference file. See [NOTICE.md](NOTICE.md). No private code or assets have been published.

## License

GNU GPL v3. See [LICENSE](LICENSE).

## Live HTTPS pilot and historical local tests

The regular pilot is https://bloodmoonpack.com/eclipse/ (existing lightweight relay only, no install). [Alpha 20 CI](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52968385898) and [deployment guide](deploy/ALPHA20-TEST.md). The installation/rollback path is documented in [HANDOFF.md](HANDOFF.md). Simulated browser tests transfer 199.2 MiB in 37.086 s cold / 4.765 s warm on the exact release CI, not a real grid benchmark. The remaining missing castle and startup demo flash are blocking issues, not accepted features.

### Historical: local live terrain test

The Windows Gateway workflow builds a downloadable standalone package, including the static WASM viewer. Extract the archive and follow `README-WINDOWS.txt`. For development with Python 3.12 or newer, run `python gateway/gateway.py --login-uri https://grid.example:8002/ --sim-ip 203.0.113.10` after building `dist/`. The gateway binds only to 127.0.0.1 and requires an explicit simulator allowlist. HTTPS login is preferred; an unencrypted legacy HTTP login requires both the command-line opt-in and explicit browser consent. Use a disposable test avatar, never production credentials on HTTP. No credentials in logs, URL or browser storage. The gateway has been exercised against a local mock XML-RPC/UDP simulator and the maintainer's live OpenSimulator test region; individual alpha features still require live validation. HTTP polling is a provisional local transport; production needs a separate security and performance review before any public deployment.

## Historical development notes (Alpha 2–12; not current state)

### World alpha 2

The loopback viewer now streams real object updates, compressed updates, terse transforms and removals, requests cache misses, displays basic untextured prims and linked transforms, and offers nearby chat on channel 0. GPU drawing, object interpretation and geometry remain in the browser. The camera focuses on the simulator-reported arrival position. Water uses the real region water height with a simplified translucent surface; sky is a generic gradient, not EEP. Unsupported mesh/sculpt/complex shapes are visibly counted as bounds (toggle off in World panel). Avatars are detected, not rendered yet. No asset decoding, PBR, movement commands, inventory, IM, or Hypergrid crossings are implemented in this alpha. Use a disposable test avatar with HTTP grids; no server changes are needed.

## World Alpha 3 — viewer workspace

Menu categories are inspired by the common viewer workflows documented in Firestorm's public `indra/newview/skins/default/xui/en/menu_viewer.xml` (LGPL-2.1). Eclipse uses its own implementation, styling, and branding. Login is a separate overlay and disappears after region entry; chat, local mini-map, area search (local IDs/types), camera controls and graphics preferences are movable windows. Menus for unimplemented systems are explicitly disabled. Movement uses authenticated, bounded LLUDP AgentUpdate flags (WASD/ZQSD, space, and hold buttons) with a 650 ms lease, serial ordering and neutral release; no simulator modifications. Avatar positions are displayed as simplified ellipsoid markers, not actual clothing or appearance. Map uses only locally received entities, not grid map tiles. Real texture/mesh/EEP/skeletal rendering, inventory, IM, building and Hypergrid teleport are still unimplemented.

## World Alpha 4 — actual scene assets

OpenSimulator recent versions wait for the viewer to request seed capabilities before sending initial scene data. The local gateway now negotiates the login-provided seed and the named GetTexture/GetMesh/GetMesh2 capabilities. Only explicitly configured origins are permitted; additional trusted origins may be set with `--caps-origin`. HTTP is only permitted with `--allow-http` (except loopback). No redirects or generic URL proxy. Texture decoding (Pillow/OpenJPEG, maximum 1024 px) runs on the PC; GPU rendering, LLSD mesh decoding and geometry run in the browser. The texture and mesh caches and concurrent fetches are bounded. RegionHandshake terrain detail UUIDs and elevation bands drive a simplified terrain texture blend. Static mesh LODs, basic prim face textures and per-face transforms are supported; rigged avatars, full parametric/sculpt shapes, alpha blending, materials/PBR, EEP, and animations are not yet implemented. Bounds are clearly counted. A missing CAPS response appears in World info instead of silently appearing as an empty region.


## World Alpha 5 — loading performance

Texture arrival no longer rebuilds the scene geometry. The browser prioritizes terrain and nearby objects, uses up to four concurrent bounded asset requests and immediately advances the queue. Meshes and their face textures can download together. A bounded 512 MiB/4096-file local disk cache of decoded textures and mesh assets is scoped to the login URI and avatar UUID, reused after successful login and CAPS negotiation, and never stores passwords or capability URLs. On Windows it lives in `%LOCALAPPDATA%/EclipseWebViewer/assets-v1`; use `--no-asset-cache` to disable it, or remove that folder with the gateway closed to clear it. World info reports disk-cache hits and concurrent requests. GPU texture memory remains bounded at 256 MiB: when under pressure, later textures may load at reduced resolution. No server renderer or new server service is required. Cold cache still requires ordinary grid asset transfers; the concurrency cap has increased from three to four. Full avatar, sculpt, complex prim and PBR support remains unfinished.


## World Alpha 6 — bounded visible-world streaming

The previous LLUDP task throttle was only 64 kbit/s (8 kB/s). The gateway now requests a total 1500 kbit/s budget (975 kbit/s task) with a 256–3000 kbit/s command-line setting, `--bandwidth-kbps`. OpenSimulator still applies its own server limits; this is normal viewer traffic, not a server-side renderer. Cached-object miss requests are batched more efficiently, and the authenticated localhost event stream drains its bounded queue faster. The viewer reports its actual camera center, axes and selectable draw distance to the simulator. The browser builds and requests assets only for objects intersecting the configured distance (64 m by default); visible and nearby objects receive priority and obsolete queued downloads are canceled before dispatch. Received objects outside that distance remain available for inspection. World info distinguishes HTTP transfer time, local asset decode time, scene rebuild time, cache hits, received objects and event backlog. Synthetic tests validate bounds and packet layout; real performance depends on the simulator, network and client. Full avatars, advanced shapes, materials and EEP are not yet implemented.

## World Alpha 7 — background scene processing

A dedicated browser Web Worker now owns the object packet store and geometry construction. Scene batches are transferred without copying across the worker boundary, unchanged batches are compared exactly and retained in GPU memory, and repeated identical scene packets do not trigger rebuilds. One build at a time is allowed, so the control/GL rendering thread does not wait on scene construction. Bounds diagnostics now distinguish waiting or unavailable mesh assets, sculpted prims and unsupported parametric shapes; fully transparent bounds are skipped. The gateway treats canceled local browser responses as normal disconnects rather than trying to respond twice (including Windows error 10053). World info reports worker build time, main-thread GPU upload time and oldest active asset request. This does not yet implement all unsupported shapes or avatars, nor guarantee the frame rate on every machine.

## World Alpha 8 — sculpt maps, straight-path prims and asset deadlines

The local gateway explicitly closes stalled CAPS exchanges after a bounded read deadline (12 seconds after connection; connection timeout 7 seconds). Browser retries for temporary HTTP failures are deferred and release a request slot rather than blocking the remaining queue. No increased server concurrency. RGB sculpt maps now become actual stitched mesh surfaces in the background worker, with adaptive resolution and original face textures. The straight-path primitive generator supports taper/scale, shear, twist and path cuts on basic profiles; hollow/profile cuts and complex curved paths still remain unsupported. Sculpt and parametric UVs, winding and materials are preliminary, not yet guaranteed Firestorm-equivalent. Existing local cache is preserved.

## World Alpha 9 — transparency and backpressure

The local JPEG2000 decoder and its native plugins are initialized before the gateway accepts HTTP requests. Disk-cache hits bypass remote transfer slots, HTTP 503 busy responses temporarily pause/requeue instead of failing resources, and metrics separate completed network transfers, local texture decoding and busy responses. The browser allows longer local response time while the gateway continues bounding outbound CAPS transfers. New opaque PNGs use RGB to save local cache space and skip the translucent pass. The WebGPU renderer now combines per-face opacity and the texture alpha channel, draws solid fragments first, then uses weighted blended order-independent transparency with depth testing and a composite pass for partial alpha. This is a practical approximation for glass and layered transparent textures, not full Firestorm alpha-mask/material/PBR semantics or refraction. Existing cached RGBA PNGs remain valid.

## World Alpha 10 — geometry allocation and shape coverage

Mesh assets retain their supplied high, medium, low and lowest LODs when available, within the existing local memory budget; an invalid high LOD no longer discards usable lower levels. Mesh instances are considered before sculpt and primitive geometry, with a bounded share of the existing triangle budget and distance-dependent LOD selection. Small sculpties use a lower map sampling resolution and complete objects are admitted to the triangle budget rather than silently cutting off individual faces. Straight-path primitive profiles now support preliminary hollow interiors, profile cuts and end/cut caps. Complex curved paths, exact parametric UV/face mapping and real rigged avatar appearance remain incomplete. Diagnostic boxes are hidden by default (enable them in Graphics Preferences); enabled boxes are translucent to reduce occlusion of real geometry. World info distinguishes loaded mesh instances, reduced LOD, geometry-budget deferrals and actual object triangles. All geometry remains client-side, with no additional request concurrency or server-side rendering. Synthetic tests exercise LOD fallback, budget priority and cut/hollow geometry; live visual correctness and performance require in-grid testing.


## World Alpha 11 — ocean horizon, environment snapshot and sculpt fidelity

Region water extends beyond region boundaries using the simulator's reported water elevation, with a world-relative sky gradient and approximate water shading. The gateway requests the explicitly allowlisted ExtEnvironment/EnvironmentSettings CAPS at login, accepts bounded LLSD and forwards only numeric parameters from an actual region EEP keyframe or legacy WindLight snapshot. Sky, sun direction and water tint are approximate; full EEP interpolation, parcel/altitude settings, clouds, reflection/refraction and dynamic updates are not implemented. Missing settings are explicitly indicated as fallback. Sculpt maps use a separate RGB-preserving conversion/cache (so transparent pixels do not destroy geometry), sampling respects map aspect and mirror UVs. Geometry detail is selectable (240k, 360k or 500k triangles), LOD considers both the avatar and camera, and diagnostics distinguish client and upstream failure categories. Cache-cold test: add `--no-asset-cache` to the gateway command; this bypasses, not deletes, the persistent cache. No new server renderer; same asset concurrency. LibreMetaverse MeshFoundry and PrimMesher are the next reference for comprehensive geometry, rigged mesh and UV handling.


## World Alpha 12 — texture residency and source-based shape/material groundwork

GPU texture admission now reserves a low-resolution allocation for each resident slot (up to 1536) within 256 MiB including mipmaps, avoiding the earlier all-or-nothing budget failure. Texture resolution is adaptively reduced on-device; mipmaps and anisotropic filtering improve sampling. The inspector distinguishes solid-color, textured and mixed objects, missing drawn texture IDs and unsupported shape families. One separate authorized ViewerAsset endpoint may be tried after a primary 404, never after permission denials, with unchanged concurrency. TextureEntry bump/shiny/texgen/glow and legacy material IDs plus per-face PBR asset assignments are decoded, but those effects and material assets are not yet fully rendered. Basic closed circular profile extrusions are generated locally; complex deformations, clipping, hollow and precise face/UV parity remain incomplete. See [source review](docs/RENDERING-REFERENCES.md). No grid-side renderer or new service. Cold and warm cache visual tests remain necessary.
