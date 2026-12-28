# Eclipse Web Viewer

A browser-native, open-source 3D viewer for OpenSimulator. The goal is to keep rendering, geometry decoding and asset processing on the user's device, not on grid infrastructure.

**Status: offline proof of concept.** This is not yet a working OpenSimulator viewer. The offline terrain preview uses an imported Aurora/Eclipse land LayerData decoder and OpenSimulator R32 files. WebGPU renders the actual height samples locally. The initial scene is a synthetic protocol fixture, not a live region. It has no grid login, relay, asset fetching, avatar, voice or video streaming.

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

See [architecture and roadmap](docs/ARCHITECTURE.md). The project will track developments in Firestorm, Aurora Viewer, OpenSimulator and WebGPU. Reference changes must be reviewed and adapted, not automatically merged. Code reused in the future must retain its copyright notices and compatible license.

The terrain decoder is imported from the public upstream Aurora revision identical to the Eclipse reference file. See [NOTICE.md](NOTICE.md). No private code or assets have been published.

## License

GNU GPL v3. See [LICENSE](LICENSE).
