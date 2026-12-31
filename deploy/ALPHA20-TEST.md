# Eclipse Web Viewer — Alpha 20, BloodMoon pilot

Ne change que le site Eclipse et son relais existant, avec sauvegarde et
restauration automatique si les contrôles HTTPS échouent. Ni Apache, ni
Robust, ni les régions, ni la voix ne sont modifiés.

## Validation du moteur avant la recette
Sur le commit de performance 95ddb6a92da7fd7886ebee602b5953e73583a97e,
GitHub Actions 52967920210 a validé toutes les suites, dont Chromium headless
avec simulation de l'API du relais et sorties GPU vérifiées.
- 846 instances mesh, 574 meshes distincts, 846 textures, 116 sculpt maps;
  1536 requêtes de ressources; 199,2 Mio, latence simulée avant et pendant
  réception; zéro ressource indisponible.
- 0,702 s première scène partielle; 33,972 s totalité à froid.
- 0,647 s première scène partielle; 3,128 s totalité à chaud, 0 requête réseau.
- Priorité géométrie à l'admission et au téléchargement, protection des faces
  présentes dans les LOD des gros meshes proches, jusqu'à dix transferts par
  session selon le plafond global EXISTANT, retrait adaptatif sur saturation.

Ce ne sont pas des mesures sur BloodMoon. Le premier affichage ne signifie
pas région entière utilisable. L'environnement partagé, les avatars, les
matériaux et les véritables meshes OpenSim ne sont pas intégralement validés.

## Installation
Télécharger l'artefact du run CI **réussi** correspondant à COMMIT.txt, vérifier
SHA256SUMS, extraire le tar dans un répertoire neuf et lancer
`sudo bash deploy/update-bloodmoon-pilot.sh` depuis candidate.
Le script valide world-alpha-20 et imprime la sauvegarde. Conserver ce chemin.
Ctrl+F5 sur https://bloodmoonpack.com/eclipse/ ; pied de page World Alpha 20.
Retour arrière : depuis candidate, utiliser le chemin réel fourni par
l'installation, `sudo bash deploy/rollback-bloodmoon-pilot.sh /var/backups/eclipse-pilot-CHEMIN_REEL`.

Un seul retour sur le temps de chargement et la géométrie de Welcome suffit;
pas de tests manuels successifs ni de changement des réglages exigé.
