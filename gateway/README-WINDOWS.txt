Eclipse Gateway - local Windows test (terrain alpha)
===================================================

Extract the entire ZIP into one folder. Open PowerShell in that folder.
Run EclipseGateway.exe with a grid login URI and the allowed simulator IP.
Example placeholders (replace these with your test grid details):

.\EclipseGateway.exe --login-uri "https://grid.example:8002/" --sim-ip "203.0.113.10"

For a legacy HTTP-only login URI, --allow-http is required and the browser
shows a second warning. HTTP can expose a reusable password hash. Prefer
HTTPS, or use a disposable test avatar with a unique password for this test.

Then open http://127.0.0.1:8765/ in Chrome or Edge. Connect, wait for
terrain, disconnect when finished. Use Ctrl+C to stop the gateway.
The local server listens on 127.0.0.1 only; do not expose its port.
Default simulator UDP allowlist: ports 8000-8100 and 9000-9100; you may
provide --port-range MIN-MAX for the actual test simulator.

No avatar rendering, movement controls, CAPS, assets, teleport, Hypergrid
or chat yet. Only login, UDP circuit, region handshake and terrain packets.
The gateway has not yet been tested with a live grid.
