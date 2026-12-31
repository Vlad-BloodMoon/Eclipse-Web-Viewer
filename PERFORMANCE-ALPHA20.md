# Mesh-first investigation — not a deployment candidate

BloodMoon Welcome (cold cache): 574 unique meshes, 846 textures, 116 sculpt
maps, 1600 transfers, 199.4 MiB reported by Alpha 19. The live screenshot still
shows incomplete architecture with no pending transfers. Slow asset admission
and incorrect geometry are separate problems.

Changes:
- reserve geometry capacity in local and HTTP admission; use live priority for
  waiting transfers; surfaces of missing meshes are lower priority;
- retain essential material faces on large nearby meshes even if the triangle
  target is exceeded, exclusively in complete-scene mode; distance LOD remains;
- allow up to ten concurrent HTTP transfers when gateway settings permit.
  Global relay max stays unchanged; client backs off after busy responses,
  then recovers gradually. No server decoding or persistent server cache added.
- clarify that the enabled/disabled diagnostic refers to the local cache.

Scheduler benchmark using 1600 synthetic resources and scaled 5 ms headers /
7 ms body delays (no real content, real network or GPU): same six slots, 57
meshes in first 100 completions vs eight in Alpha 19. One run: 90% mesh
completion 2774 ms vs 3945 ms; ten slots 1472 ms, all requests 2312 ms vs
4156 ms baseline. Not extrapolatable to a live region. Existing local unit
tests and 39 gateway tests pass. No automatic release assembled for this branch.
Outstanding: real HTTP/browser benchmark with heterogeneous large asset sizes,
verify visuals with actual grid assets, remaining EEP/PBR/sculpt/avatar issues.

Second test gate: 846 mesh instances with 574 mesh UUIDs, 116 sculpt maps,
846 texture UUIDs, real compressed mesh/JP2 files with varied image sizes;
199.16 MiB cold payload. A loopback server adds 50 ms before response headers
and 72 ms between body chunks. Assert all required assets, complete geometry,
real GPU output, cold exact transfer count and zero transfers on warm reload.
LLUDP packet demand counts verified locally. Browser gate is delegated to CI:
Chromium launcher on this workspace lacks the executable.
