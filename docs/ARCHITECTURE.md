# Architecture and roadmap

For the current implementation status, see [HANDOFF.md](../HANDOFF.md) and [TODO.md](../TODO.md). The milestones below are historical architectural context, not the current backlog. The separate Eclipse visual identity is deferred until parity is accepted.

## Current architecture (Alpha 20)

Browser talks to a bounded HTTPS relay, using authenticated LLUDP and named CAPS on the grid side. Raw compressed assets decoded in client workers, IndexedDB raw/decoded cache, typed scene batches and WebGPU; no server decoding in the public pilot. Per-session up to ten HTTP transfers under the existing global server cap; adaptive backpressure. Distinguish LLUDP bandwidth request from HTTP asset traffic. Incomplete geometry remains the primary issue despite empty asset queue: instrument UUID demand, delivery to worker, real LOD/face and draw lifecycle. Do not equate transport completion with geometry completeness. Startup currently renders the offline fixture before login; separate live boot state from explicit offline preview. See HANDOFF for live evidence and pending fixes.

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



### EEP region environment (internal milestone)
Read-only ExtEnvironment / EnvironmentSettings payloads provide bounded, sanitized sky and water tracks. The browser advances the simulator phase locally and selects the nearest available altitude track below the avatar altitude. Numeric values interpolate across midnight and celestial rotations use shortest-path quaternion SLERP. Cloud and water-normal UUIDs for the sampled frame join the existing bounded CAPS asset queue and linear-map GPU cache; missing textures never invent unrelated asset content. No extra grid polling and no increased network concurrency. Idle animation invalidates at 5 Hz only in a visible connected tab. Sky gradient/celestial glow, cloud blending, animated water Fresnel/fog, and direct material/terrain lighting are approximations, not full EEP atmospheric scattering or scene reflection/refraction. Legacy/static environment remains supported. Parcel/personal environment, environment push events, crossfades of texture IDs and reflection probes remain outstanding.

Deployment target proposed by the maintainer: `https://bloodmoonpack.com/eclipse`, with a static build and secure browser-compatible protocol transport (NET-10, blocked until verified). The next maintainer acceptance test must use this HTTPS URL, connect to the live grid, and render locally without installation. A trailing-slash redirect is acceptable for static relative asset resolution. Validate transport, security and measured load first. The loopback executable is a developer diagnostic only. No server rendering, new BloodMoon services, or production changes in this milestone.


### NET-10 : opt-in HTTPS relay
See [WEB-RELAY.md](WEB-RELAY.md) for the bounded multi-session relay, device-side JPEG2000 decoding and IndexedDB cache, deployment templates and pilot gates. No production service has been deployed.
