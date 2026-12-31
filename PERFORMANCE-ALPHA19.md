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
