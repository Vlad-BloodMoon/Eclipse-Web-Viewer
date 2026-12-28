# Architecture and roadmap

For the current implementation status, detailed Firestorm feature-parity checklist and session handover, see [TODO.md](../TODO.md). The milestones below are historical architectural context, not the current backlog. The separate Eclipse visual identity is deferred until parity is accepted.

## Non-negotiable goals

- Browser-local WebGPU rendering and Rust/WebAssembly computation. No remote desktop, video streaming, GPU server or native viewer instance per connection.
- Minimal incremental grid load; measure relay traffic, memory and CPU instead of promising zero server cost.
- OpenSimulator first, including variable regions and eventually Hypergrid.
- Keep the client and relay independent of BloodMoon-specific databases or infrastructure.
- Public development, reproducible CI, maintainable components and an audit of dependencies and license notices before importing code.

## Milestones

1. **Offline terrain preview** — done: browser-local rendering, real LayerData decoder with synthetic packet fixtures, R32 import, camera. Original demo replaced with decoded terrain; no grid connection.
2. **Portable protocol core** — evaluate the existing Eclipse modules for LLSD, messages, geometry and terrain. Land terrain decoder and native/WASM tests are in place. Next: LLSD, message framing and prim geometry; keep networking separate from parsing.
3. **Gateway proof of concept** — local prototype: XML-RPC login and bounded LLUDP circuit/terrain events via same-origin HTTP polling, validated against a mock simulator. Next: secure WebSocket-to-UDP transport and allowlisted grid routing; no GPU or scene processing. Evaluate HTTP/CAPS proxying for browser CORS and HTTPS constraints. Never expose a general-purpose UDP/HTTP proxy. Use bounded queues, quotas, session isolation, authenticated short-lived sessions, origin checks, redacted logs and TLS. Test with a mock simulator before any production access.
4. **OpenSim test grid** — real login, terrain, prims, movement and chat; measure gateway overhead before any BloodMoon deployment.
5. **Assets and avatars** — browser-local JPEG2000/mesh decoding, textures, cache, appearance and animation.
6. **Features** — inventory, teleport, Hypergrid, voice using browser-native WebRTC, build/edit, accessibility and localization.

## Upstream review

Track Firestorm (OpenSim compatibility and features), LibreMetaverse (client protocol, PrimMesher and MeshFoundry, rigging, inventory), Aurora Viewer (Rust algorithms and rendering), Second Life Viewer (relevant protocol behavior), OpenSimulator (server compatibility), and wgpu/WebGPU (browser capabilities).

For each upstream release, record the source/version, relevant changes, applicability to OpenSim/web, tests and license/attribution. Prioritize security, OpenSim compatibility and performance. Maintain a feature/parity backlog; never automatically merge unrelated upstream code. The `Upstream Review Watch` workflow runs every Monday and on demand. Its job summary lists the latest releases, tags and current heads. Compare summaries and record relevant changes in the backlog before adapting code; no automatic merges or issue spam.

The desktop renderer currently depends on native-only GPU features; do not assume that compiling it for WASM will produce a working WebGPU client. Evaluate portable shaders and use browser-compatible texture binding, instancing and caching.
