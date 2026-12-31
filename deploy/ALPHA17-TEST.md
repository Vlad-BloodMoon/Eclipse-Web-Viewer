# Eclipse Web Viewer — Alpha 17, candidat de recette BloodMoon

Ce lot concerne le pilote existant, pas Robust, les simulateurs OpenSim ni les services vocaux. Il n'est ni une sortie finale, ni une validation visuelle contre Firestorm. Ne pas fusionner main pour cette recette.

## Étape 1 — installation du candidat
Dans les artefacts du run CI **réussi** correspondant au commit indiqué dans COMMIT.txt, télécharger `eclipse-alpha17-bloodmoon-pilot.zip`. Transférer ce ZIP sur la VM Robust, par exemple dans un répertoire neuf `~/eclipse-alpha17-test`. Sur la VM, depuis ce répertoire :
```bash
python3 -m zipfile -e eclipse-alpha17-bloodmoon-pilot.zip .
sha256sum -c SHA256SUMS
mkdir -p candidate
tar -xzf eclipse-alpha17-server.tar.gz -C candidate
cd candidate
sudo bash deploy/update-bloodmoon-pilot.sh
```
Vérifier que le script imprime "Eclipse HTTPS relay config OK (6 transfers)" puis "Pilot updated". Conserver **le chemin exact de sauvegarde** imprimé par le script. Il ne faut pas changer le service, le pare-feu, Apache, le login URI ou les limites existantes. L'update coupe brièvement les sessions Eclipse, pas les connexions Firestorm. En cas d'échec, la procédure tente automatiquement de restaurer le pilote précédent. Ce script n'est pas exécuté automatiquement par GitHub et exige l'accord de Mickaël.

## Étape 2 — recette consolidée
1. Ouvrir https://bloodmoonpack.com/eclipse/ sur la machine autorisée par le pilote. Recharger avec Ctrl+F5 ; le pied de page doit indiquer World Alpha 17. Vérifier la splash page et la connexion de BloodMoon, sans changement de grille.
2. En sandbox ou une région réellement voisine d'une autre, comparer la même caméra avec Firestorm. Tester sans cache à froid puis avec cache à chaud. Noter le temps de première scène exploitable, textures/meshes/sculpties manquants, transparences et FPS. Pour comparer à froid, utiliser le bouton de suppression du cache local, pas celui du simulateur.
3. Augmenter la distance à 512 puis 1024 m. Dans World info, observer annonces, circuits enfants prêts, paquets de terrain et objets voisins. Vérifier visuellement les frontières, puis réduire à 64 m. Les vrais objets et terrains hors portée doivent disparaître sans déplacer l'avatar. Si le simulateur n'annonce pas les voisins, noter les compteurs ; ne pas conclure de la seule présence d'eau.
4. Comparer le ciel, les nuages, les couleurs de l'eau et l'horizon dans les deux réglages de couleur EEP/Compatible. Les deux utilisent les données d'environnement reçues du simulateur, mais il reste des approximations de rendu. Vérifier si une région avec un niveau d'eau différent se raccorde correctement.
5. Pour évaluer la charge du relais, sur la VM avant connexion puis après chargement et déconnexion :
```bash
systemctl show eclipse-relay.service -p MemoryCurrent -p CPUUsageNSec -p IPIngressBytes -p IPEgressBytes -p TasksCurrent
```
Les compteurs CPU/bytes sont cumulatifs ; les comparer par différence sur des durées similaires. Ne pas envoyer de mot de passe, de token ni d'URL CAPS.
6. Si un problème empêche la recette, indiquer l'étape, la région, la distance, le cache et une capture de World info, sans identifiants de connexion.

## Retour arrière après une recette
Depuis le répertoire candidate, remplacer le paramètre par le chemin imprimé par le script, sans deviner le nom :
```bash
sudo bash deploy/rollback-bloodmoon-pilot.sh /var/backups/eclipse-pilot-CHEMIN_A_REMPLACER
```
Le script conserve aussi l'état présent avant le retour arrière, remplace uniquement le site Eclipse et son code relais, et vérifie l'API HTTPS. Ne pas revenir au précédent code en modifiant Robust.

## Limites du candidat
- Connexion BloodMoon configurée par le relais et splash page ; gestionnaire de grilles éditable et Hypergrid complet non disponibles.
- Terrain, objets, eau et accès aux assets voisins sont implémentés et testés avec simulateurs artificiels et WebGPU ; la vraie grille et le coût réseau ne sont pas encore validés.
- Les régions voisines ne peuvent être contactées que sur les endpoints déjà autorisés du relais. Le shader utilise toujours l'atmosphère et l'eau de l'environnement partagé actif du root pour la lumière, les vagues et les textures. Pas de franchissement de régions ni de téléportation complète.
- Les environnements partagés et les outils du viewer ne sont pas encore à parité complète. Le rendu exact, avatars rigged, voix, inventaire et autres interfaces font partie du chantier ultérieur, ainsi que le choix des presets jour/nuit.
