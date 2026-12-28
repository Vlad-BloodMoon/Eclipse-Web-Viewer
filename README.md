# Eclipse Web Viewer

A browser-native, open-source 3D viewer for OpenSimulator. The goal is to keep rendering, geometry decoding and asset processing on the user's device, not on grid infrastructure.

**Status: offline proof of concept.** This is not yet a working OpenSimulator viewer. The first demo uses WebGPU for rendering and a small Rust/WebAssembly core to generate a terrain and a prim. It has no grid login, relay, asset fetching, avatar, voice or video streaming.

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

## Browser-hosted demo

After selecting **GitHub Actions** in Settings → Pages, run **Publish Web Prototype** manually from the Actions tab. This publishes only the offline static demo; no OpenSimulator server is contacted.

## Architecture and maintenance

See [architecture and roadmap](docs/ARCHITECTURE.md). The project will track developments in Firestorm, Aurora Viewer, OpenSimulator and WebGPU. Reference changes must be reviewed and adapted, not automatically merged. Code reused in the future must retain its copyright notices and compatible license.

This initial implementation is original code; no private Eclipse Viewer source has been published here.

## License

GNU GPL v3. See [LICENSE](LICENSE).
