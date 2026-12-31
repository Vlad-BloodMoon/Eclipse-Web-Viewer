# Eclipse Web Viewer — Alpha 19, candidat de recette performance BloodMoon

Ce paquet ne change que le site Eclipse et son relais existant, avec sauvegarde
et retour arrière automatique si le contrôle HTTPS échoue. Il ne modifie pas
Robust, les régions OpenSim, Apache, le pare-feu, ni la voix. Ne pas fusionner
main pour la recette. Aucune installation automatique.

## Validation avant la recette
- 39 tests passerelle et suites front/Rust/WASM, rendu WebGPU, workers et cache.
- Dans Chromium headless avec rendu logiciel WebGPU, via une simulation locale
  de l'API du relais (pas une vraie grille) : 800 instances mesh, 409 600
  triangles, 800 textures 512×512 distinctes et 800 meshes distincts.
- Sur la branche de performance, 1,107 s jusqu'à la première observation
  d'une scène partielle (mesh et texture), 15,128 s au complet à froid
  (1 600 requêtes, 109,2 Mio), 0,549 s à la première scène partielle et
  3,478 s au complet à chaud (0 nouvelle requête d'asset).
- Aucun mesh ni texture manquant dans ce test. Vérification des pixels GPU.
- Ces chiffres ne prédisent pas la vitesse réelle sur BloodMoon ni les FPS
  matériels. Le contenu simulé ne couvre ni les avatars rigged, ni la diversité
  des matériaux, EEP, sculpties et régions adjacentes d'une grille réelle.

## Installation uniquement si souhaitée par Mickaël
Télécharger l'artefact du run CI **réussi** correspondant à COMMIT.txt, vérifier
le ZIP et SHA256SUMS, extraire le tar dans un répertoire neuf et lancer
`sudo bash deploy/update-bloodmoon-pilot.sh` depuis le répertoire candidate.
Le script valide la version world-alpha-19, puis imprime le chemin exact de
sauvegarde root-only. Conserver ce chemin. Ctrl+F5 sur
https://bloodmoonpack.com/eclipse/ ; pied de page World Alpha 19.

## Priorité du candidat
Vitesse de chargement à froid et à chaud, stabilité de la fluidité. Pas de
micro-recettes exigées. En cas de retour volontaire, noter si BloodMoon_Welcome
devient utilisable plus vite, à distance et paramètres identiques.
Les réglages et la mémoire du cache restent locaux au navigateur. Les LOD
adaptatifs sont utilisés, les textures peuvent être réduites sous pression
GPU, la géométrie complète est recherchée. Fidélité EEP, géométries distordues
Freeland4, avatars, voisins et finitions du login n'ont pas été validés par ce
chantier de performance.

Retour arrière : depuis candidate, utiliser le chemin réel fourni par
l'installation, `sudo bash deploy/rollback-bloodmoon-pilot.sh /var/backups/eclipse-pilot-CHEMIN_REEL`.
