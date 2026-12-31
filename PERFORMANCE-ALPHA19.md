# Alpha 19 — chantier performance (pas une livraison)

Alpha 18 a échoué à la recette réelle (chargement lent, même cache chaud).
Ne pas déployer cette branche sur BloodMoon. Aucun test de diagnostic
supplémentaire demandé à Mickaël. L'objectif est de mesurer avant toute recette.

- Découverte des UUID visibles avant le calcul des triangles (transfert et
  décodage peuvent commencer pendant que le worker construit la scène).
- Décodage des meshes dans des workers séparés (1–2 selon CPU client).
- Batches Float32 sans gigantesques tableaux de nombres JavaScript intermédiaires.
- Cache LRU borné (128 MiB de géométrie transformée) des faces par instance,
  transformée mondiale, texture entry, LOD et matériau. Aucune réduction du
  nombre d'objets ou du détail demandé pour obtenir les résultats du benchmark.
- Le cache de géométrie est dérivé, jetable et n'est pas le cache persistant
  des assets. Sur pression mémoire, éviction/recalcul, pas omission de la scène.

Bench comparatif local : depuis ce checkout, avec un checkout Alpha 18 à côté :
`node --expose-gc scripts/bench-loading.mjs ../../alpha18-dev/web/objects.mjs ../web/objects.mjs`

Scène artificielle 800 instances, 400 000 triangles ; mêmes coordonnées
Float32 vérifiées. Sur une exécution : Alpha 18 1583 ms froid et 649 ms médian
reconstruction ; branche 716 ms froid et 81 ms médian reconstruction ; demande
d'assets 4,9 ms. Les résultats varient selon machine/JIT/GC. Ce n'est pas un
chrono de chargement réel, ni un benchmark réseau ou GPU. La mémoire
supplémentaire de la géométrie dérivée est bornée, mais le coût GPU réel et
l'impact du cache sur un appareil modeste restent à vérifier.

Critères de sortie : reproduire aussi une scène dense avec de nombreux UUID
distincts, mesurer temps jusqu'au premier rendu exploitable et scène complète,
temps CPU/UI, FPS, transfert froid/chaud et mémoire sur navigateur réel. Pas
de promesse de gain BloodMoon avant mesure. EEP fidèle, artefacts Freeland4
et UI restent des chantiers distincts.

## Stage 2: network and persistent decoded mesh cache
- Session-scoped HTTP keep-alive for granted CAPS origins, bounded idle pool,
  strict existing URL validation and response limit/deadline. Stale GET
  connections may be retried once; no fallback on HTTP denials. Tests verify
  30 requests over one connection, isolation, server-close and size guard.
  Reuse depends on simulator HTTP behavior; not a measured BloodMoon gain.
- Mesh cache record v1 stores decoded local typed arrays within existing
  persistent cache budget (maximum record 16 MiB); larger records still use
  raw assets and worker decoding. A corrupt record falls back to original
  content. Tests assert identical vertices/UV/indices and no raw transfer
  on a decoded hit.
- Batch IndexedDB writes (up to 16 records or ~8 MiB per transaction);
  bounded pending storage with read-through and graceful logout flush.
  Under extreme write pressure optional cache writes can be skipped, not
  world geometry or downloads. Browser fixture exercises raw/decoded
  isolation, batched writes, decoded mesh worker and a 64-distinct-texture
  cold/warm queue. This is synthetic and not a full scene rendering test.

## Stage 3 — full live viewer fixture
The browser logs in through a loopback mock of the gateway API and receives
valid compressed object updates and a LayerData patch. The production viewer,
WASM, scene worker, texture and mesh workers, IndexedDB and WebGPU render path
run together. Offscreen software WebGPU provides real GPU submissions and
pixel readback; this is not a real grid/network or physical GPU FPS benchmark.
A completed CI run with 800 instances, 409600 triangles, 384 distinct assets
(256 256x256 textures, 128 meshes) measured 5069 ms complete at cold login
(384 requests, 9.2 MiB), and 2267 ms complete on cached login (zero requests),
with all objects and textures resident. First scene observation 1770 ms cold,
2081 ms warm. Increasing fixture to 1600 distinct assets at 512x512 puts
more pressure on the real pipeline. Adaptive scene-build interval replaces
fixed 750 ms during loading; GPU frame submission respects previous-frame
completion, avoiding an unbounded render queue.

Stress 1600 assets (800 textures 512x512 + 800 meshes), 109.2 MiB froid,
CI 52947360137: 1107 ms première scène partielle, 15128 ms complète,
549 ms première scène partielle chaude, 3478 ms complète chaude, aucune
requête asset chaude. 0 mesh/texture manquant et 0 erreur. Test synthétique
dans vrai Chromium, GPU logiciel, API relais de test; pas une mesure BloodMoon.
