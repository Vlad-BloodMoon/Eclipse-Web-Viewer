# TODO — Eclipse Web Viewer

**Dernière mise à jour : 29 décembre 2026 — World Alpha 12 et pilote transport web, CI validée.**  
**Ce fichier est la source de vérité pour reprendre le développement dans chaque nouveau chat.**

## 1. Objectif et ordre des phases

1. **Clone web fonctionnel de Firestorm** : viser la parité du rendu, des fonctionnalités, des menus, fenêtres, outils, raccourcis et comportements du viewer de référence sur OpenSimulator. Ne pas se contenter d'un visualiseur 3D ni de fonctions fictives.
2. **Stabilisation et validation** sur plusieurs régions, avatars, configurations graphiques et connexions, avec des mesures comparatives Firestorm.
3. **Identité visuelle Eclipse** : uniquement après validation de la parité de la phase 1 par le mainteneur. Aucune refonte de marque, palette ou éléments décoratifs n'est prioritaire avant cette validation.

Firestorm est la référence fonctionnelle et ergonomique. Exploiter les sources publiques autorisées et compatibles (dont les définitions de menus XUI, selon leur licence), conserver leurs notices et distinguer les fonctionnalités des marques et ressources tierces. Ne pas copier de ressources propriétaires/non autorisées ni présenter Eclipse comme le produit officiel Firestorm. Pour les éléments d'interface non réutilisables, réaliser leur équivalent fonctionnel.

### Contraintes impératives

- Dépôt GitHub public ; compilation et publication via GitHub Actions. Ne pas déplacer vers un dépôt privé sans accord du mainteneur.
- Rendu 3D local WebGPU, calcul client Rust/WASM et Web Workers ; pas de Firestorm distant, de streaming vidéo, de GPU serveur ou de conteneur Firestorm par utilisateur.
- Pas de service supplémentaire sur BloodMoon en production sans validation. Le gateway local Windows est provisoire : il traduit les protocoles réseau, il ne rend pas la scène. Le **zéro installation** est un critère bloquant de la livraison publique : ni exécutable local, ni extension ni PWA obligatoire. Le gateway Windows est réservé au développement. Ne pas prétendre avoir résolu les limitations UDP/CORS des navigateurs ; étudier et mesurer un relais réseau léger ou un transport compatible OpenSimulator sans rendu serveur.
- La grille conserve ses services habituels. Mesurer l'impact des connexions et des transferts ; ne pas augmenter arbitrairement la concurrence, le trafic ou les limites.
- OpenSimulator d'abord, régions variables et Hypergrid à terme. Ne pas nuire à la compatibilité des autres grilles.
- Décision mainteneur : Eclipse est un viewer OpenSimulator généraliste, pas un viewer limité à BloodMoon. L'URL d'hébergement ne définit pas la grille de destination. Prévoir gestionnaire de grilles, connexions aux régions externes raccordées à la grille, téléportations et Hypergrid selon les protocoles habituels ; aucune installation ni modification obligatoire chez les hébergeurs de régions. Le pilote à liste IP fixe ne constitue pas l'architecture finale. Le relais doit vérifier les destinations dynamiques, limiter l'accès aux réseaux privés/services internes et protéger les connexions (CAPS/HTTPS, politique explicite pour les transports historiques). Ne pas imposer de réseau privé Proxmox pour la compatibilité ; option d'optimisation seulement. Port local 8766 proposé et constaté libre sur Robust ; 8765 déjà utilisé par /3d/presence, ne pas le modifier.
- Utiliser des données authentiques de la grille, jamais des textures ou avatars décoratifs pour donner l'impression que le système fonctionne.
- Ne pas désactiver les protections de sécurité ou de permissions pour faire fonctionner une fonctionnalité.
- Suivre activement les nouvelles versions de Firestorm et les autres upstreams : voir §7.

### Exigences navigateur et persistance — décision mainteneur (29/12/2026)

- À la livraison publique, ouvrir une URL HTTPS stable dans un navigateur pris en charge suffit. Aucun téléchargement, installation, service local ni manipulation PowerShell. L'installation PWA peut être facultative, jamais une condition. Les builds Windows restent des outils de développement.
- Conserver l'ensemble des usages habituels du viewer de référence : menus et commandes, fenêtres et dispositions, raccourcis, réglages graphiques et audio, historique des téléportations (TP), favoris, AO viewer, profils de connexion et options de démarrage (dernière position, home, destination). La parité fonctionnelle est prioritaire ; conserver une interface visuellement distincte, sans nouvelle identité graphique intensive à ce stade.
- Préférences locales versionnées sur une origine HTTPS stable : IndexedDB pour données structurées, OPFS/Cache Storage/IndexedDB selon benchmark pour assets et cache borné ; stockage léger pour options non sensibles. Séparer préférences par appareil (GPU, distance, qualité) et par grille/avatar (AO, historique, favoris, commandes), gérer migrations, quotas, éviction et plusieurs onglets. Demander la persistance navigateur si disponible ; elle n'est pas garantie. Les mises à jour ne doivent pas effacer ces données.
- Écran de connexion : mémoriser avec consentement la grille, le prénom/nom et la destination ; formulaire compatible gestionnaire de mots de passe du navigateur/OS et option de connexion rapide. Ne jamais conserver mot de passe, hash réutilisable, identifiants de session ou URLs CAPS dans localStorage, IndexedDB, cache, exports ou logs. Une reconnexion sans ressaisie complète peut utiliser le gestionnaire de mots de passe ; une session durable éventuelle exige une authentification HTTPS, jetons révocables côté service et cookie Secure/HttpOnly/SameSite, audit et déconnexion effective. Ne pas promettre la connexion automatique avant validation du protocole et de la sécurité. HTTP historique n'est pas acceptable pour une livraison web publique.
- Prévoir export/import versionné des préférences sans secrets, effacement des données par compte et contrôle du cache. Historique chat/IM privé facultatif, local, configurable et supprimable ; pas de mélange entre avatars. La synchronisation multi-appareils n'est pas automatique : étudier seulement en option explicite, sans nouvelle base ni service BloodMoon non approuvé. Inventaire, objets et données de grille restent autoritatifs côté OpenSimulator.
- Critères de recette : ouvrir depuis un profil vierge sans installateur, se connecter via HTTPS, modifier préférences, créer un historique TP et configurer AO réel ; fermer/réouvrir/mettre à jour, vérifier restauration et séparation entre avatars/grilles ; vérifier changement de navigateur, stockage refusé/effacé, quota, export sans secrets, déconnexion/révocation et cache. Mesurer CPU/RAM/bande passante/latence d'un éventuel transport pour 1, 10 et 40 sessions, fixer le budget avec le mainteneur avant déploiement. Ne pas confondre démo Pages statique et accès live sans installation.
- Références : [MDN StorageManager.persist](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist), [MDN WebTransport](https://developer.mozilla.org/en-US/docs/Web/API/WebTransport_API), [OWASP HTML5 Security](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html), [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

### Nouvelle cadence de livraison — décision du mainteneur (28/12/2026)

Le développement continue par petits commits techniques si nécessaire, mais **plus de demande de téléchargement/test utilisateur à chaque correction**. Les builds CI intermédiaires sont internes. Alpha 12 reste la base technique vérifiée ; son test par le mainteneur est facultatif. Ne pas solliciter un nouveau test simplement parce que la compilation est verte.

| Lot de validation | Périmètre avant proposition de test |
|---|---|
| 1 — Géométrie | GEO-02 à GEO-06 : moteur paramétrique complet, meshes, sculpties, UV, faces, transformations, LOD ; partir des algorithmes amont compatibles et de fixtures déterministes. |
| 2 — Matériaux | REN-01/02/06/07/08 : textures, teintes par face, transparence, glow, fullbright, bump/shiny, normal/specular et PBR, budget/cache. |
| 3 — Environnement | REN-03/04/05/06/09 : terrain, mer, ciel, EEP, éclairage, ombres. |
| 4 — Avatars | Jalon D : apparence authentique, vêtements, attachments, rigging, animations. |
| 5 — Performances | PERF-03 à PERF-08 : mesures de chargement, fluidité, cache et régions denses ; optimiser dès les lots précédents, pas seulement à la fin. |
| 6 — Fonctionnalités | Jalons E/F : commandes, interactions, inventaire, communication, construction et autres fonctions. |
| 7 — Identité visuelle | Après validation de la parité fonctionnelle. |

**Prochaine livraison utilisateur : regroupement des lots 1 à 3**, avec tests automatiques de géométrie, matériaux et rendu, mesures de performance, absence de régression de connexion et comparaison documentée avec les références amont. Pour le rendu GPU, ajouter une scène reproductible et des captures automatisées sur un environnement WebGPU compatible ; signaler explicitement si ce test ne peut pas être exécuté. Les fixtures synthétiques sont des tests internes, pas un remplacement de la vraie scène. Ne pas annoncer une parité non démontrée. En cas de blocage réel qui exige une connexion à BloodMoon, isoler la question et demander une seule validation ciblée, sans refaire toute la procédure. Pas de date ni de gain garanti sans preuve.

## 2. Situation au point de reprise

| Élément | Information |
|---|---|
| Dépôt | [Vlad-BloodMoon/Eclipse-Web-Viewer](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer), branche `main` |
| Dernière version exécutable | World Alpha 12, commit [ba1f9ff](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/commit/ba1f9ff30207cf409a37f3e1735a9c6c540ed4bf) |
| Windows | [Build #52308923570](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52308923570#artifacts), succès, artifact Eclipse-Gateway-Windows-x64 |
| Tests CI | [Run #52308923517](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52308923517), succès |
| Publication Pages | [Run #52308923637](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52308923637), succès ; démo hors ligne |
| Test utilisateur | Alpha 10 validée partiellement en live : amélioration nette à proximité, chargement presque instantané avec cache chaud, sculpties déformées et lointain incomplet, mer/ciel insuffisants. Alpha 11 testée à froid : proximité presque instantanée, mais textures manquantes et forte différence de rendu (voir ci-dessous). |
| Scène de référence | Sandbox_BM (256 × 256 m), comparaison même avatar, position et caméra dans Firestorm et Eclipse |
| Dernière référence observée | Firestorm 7.2.2.79439 sur la capture du mainteneur ; ce n'est pas nécessairement la version amont la plus récente |

**Dernier constat Alpha 9 (capture utilisateur, une scène particulière, cache non contrôlé)** : 4299 objets dessinés, 1024 prims, 2 meshes, 815 sculpties, 2457 volumes de remplacement, 2774 formes complexes non prises en charge ; 514 textures, 39 assets mesh, 273 sculpt maps, 0 en attente, 560 hits cache disque, 52 ressources indisponibles, 45 erreurs sur 319 tentatives, HTTP moyen 190 ms, décodage 22 ms, construction de scène worker 950 ms. Ce sont des compteurs différents (assets vs instances), pas une mesure de FPS. L'amélioration des textures et du cache est visible, mais les formes, l'avatar, l'eau et l'éclairage restent très éloignés de Firestorm.

**Alpha 10** : LODs présents dans les assets mesh décodés et sélectionnés selon distance/budget, allocation de géométrie privilégiant les vrais meshes, réduction adaptative du détail des sculpties, prims linéaires creux/découpés (UV/faces encore préliminaires), optimisation des transformations, volumes de remplacement masqués par défaut et translucides si activés, compteurs de géométrie. Tests synthétiques locaux et CI réussis, **validation visuelle réelle en attente**. Ne pas confondre compilation verte et parité graphique.

**Retour terrain Alpha 10 (28/12/2026)** : 3292 dessinés, 2010 prims, 198/198 instances mesh chargées (198 LODs réduits), 0 déféré par budget géométrique, 225133 triangles objet, 1083 sculpties, 0 bounds, 2351 skipped dont 339 hors draw distance, 2345 prims complexes non prises en charge (compteurs non additifs), 517 textures, 41 meshes, 273 sculpt maps, 908 hits cache disque, 136 indisponibles, 16 transferts/60 tentatives/46 erreurs, HTTP 357 ms, décodage 123 ms, construction worker 188 ms, GPU upload 2 ms. Le cache explique une part du gain apparent ; mesurer à froid avec `--no-asset-cache` (sans effacer le cache existant). Les distances/caméras des captures ne sont pas strictement identiques.

**Alpha 11 (code, validation live en attente)** : mer au-delà de la région à la hauteur réelle du handshake, horizon relatif à la caméra, première lecture d'un snapshot d'environnement EEP/WindLight via CAPS read-only, palette et direction soleil approximatives (pas de simulation EEP complète, ni nuages/reflets dynamiques). Géométrie locale réglable 240k/360k/500k triangles ; priorité/LOD selon distance caméra et avatar, sampling sculpt conforme aux proportions du map, UV miroir et RGB sans alpha prémultiplié ; cache sculpt séparé, diagnostic des erreurs par catégorie. Aucune augmentation de concurrence ou nouveau service grid. Les 2345 prims complexes nécessitent encore un moteur de géométrie complet.

**Retour terrain Alpha 11, cache disque désactivé (28/12/2026)** : 3241 dessinés, 1959 prims, 198/198 meshes (195 LOD réduits), 1083 sculpties, 0 bounds, 2345 prims complexes non pris en charge, 513 textures, 39 meshes, 273 sculpt maps, 0 pending/hits, 912 transferts/956 tentatives, 42,8 MiB, 46 erreurs, HTTP 257 ms, décodage 64 ms, worker 270 ms, GPU upload 0 ms. 84 refus de budget texture local et 43 HTTP 404 texture ; mer/horizon présents mais ciel EEP approximatif. Les prims de couleur unie ne sont pas forcément des textures manquantes. La caméra diffère sur les captures.

**Alpha 12 (code, validation live en attente)** : allocation GPU avec réserve basse résolution, mipmaps, filtrage anisotrope, distinction des objets colorés/texturés/mixtes et textures réellement manquantes, seconde route CAPS explicitement accordée au plus une fois après 404. Lecture des paramètres TextureEntry (bump/shiny/texgen/glow/matériaux legacy), ExtraParams 0x80 (UUID matériaux PBR par face, sans rendu PBR), premières extrusions circulaires fermées simples, diagnostic des familles non supportées. Documentation des sources [Firestorm et LibreMetaverse](docs/RENDERING-REFERENCES.md). Tests synthétiques Node et 14 tests Python réussis ; CI, Windows et Pages réussis ; validation WebGPU réelle et visuelle en attente. Aucun nouveau service grille, concurrence inchangée.

## 3. Statuts et méthode

- [x] = implémenté dans le périmètre précisément indiqué (preuve technique, pas nécessairement parité complète).
- [~] = partiel / prototype / à compléter et tester ; ne jamais présenter comme terminé.
- [ ] = non implémenté ou non vérifié.
- P0 = bloquant pour le prochain jalon ; P1 = indispensable à la parité ; P2 = fonctionnalités à traiter après le socle ; P3 = identité visuelle différée.

Pour chaque tâche : identifier le comportement de référence, lire le code existant et amont, définir les critères d'acceptation, développer avec limites et gestion des erreurs, ajouter un test, vérifier la compilation et demander si nécessaire un test réel. Mettre à jour le statut seulement à partir d'une preuve. Les PR/commits doivent référencer l'identifiant de tâche.

## 4. Checklist de parité

### Jalon A — Connexion, données et transport

- [x] **NET-01** — Login XML-RPC via gateway local et circuit LLUDP authentifié, test mock et connexion réelle observée.
- [x] **NET-02** — Handshake région, LayerData terrain, ObjectUpdate/Compressed/Terse/Kill, récupération des cache misses, AgentUpdate, chat local.
- [x] **NET-03** — CAPS seed et récupération GetTexture/GetMesh/GetMesh2/ViewerAsset, origines autorisées et délais bornés.
- [~] **NET-04 (P0)** — Robustesse en connexion froide/chaude, récupération des assets manquants, annulations de requêtes et reconnexion. Alpha 9 améliore fortement la situation ; expliquer les 52 indisponibles et 45 erreurs (code HTTP, type, timeout, erreur de décodage, permission, refus définitif vs réessayable).
- [~] **NET-05 (P1)** — Transport localhost par polling ; évaluer WebSocket authentifié, débit, file d'événements et latence, sans augmenter la consommation du serveur.
- [ ] **NET-06 (P1)** — Teleport intra-grille, destination/coordonnées, téléport home/landmark, échecs et transitions, reconfiguration du circuit/CAPS.
- [ ] **NET-07 (P1)** — Franchissement de régions, régions voisines, child agents, varregions, coordonnées et scènes multi-régions.
- [ ] **NET-08 (P0 pour gestionnaire de grilles ; P1 Hypergrid)** — Gestionnaire multi-grilles : saisir/modifier/supprimer/enregistrer Login URI, grille préférée/par défaut et profil de connexion par grille/avatar, découverte standard `get_grid_info` (login, gridname, gridnick, welcome/splash, economy/helper, about, register, help, password, gatekeeper, uas et extensions annoncées) ; métadonnées optionnelles, rafraîchissement, erreurs et fallback manuel. Afficher la vraie splash page si HTTPS et intégration autorisée par la grille (iframe isolée, pas de secrets, fallback lien/infos si CSP/X-Frame-Options ou HTTP bloquent). Ne pas proxifier du HTML tiers sous l'origine privilégiée. Tester deux grilles distinctes + région externe, destination dynamique vérifiée, passage/retour Hypergrid, paramètres de grille isolés ; aucune configuration imposée aux hébergeurs de régions. Lire [Robust.ini.example – GridInfoService](https://github.com/opensim/opensim/blob/master/bin/Robust.ini.example) et sources viewer compatibles. Informations economy annoncées, symbole et solde réels via protocoles de login/monnaie, transactions et achat selon capacités et politique grille (respect des restrictions BloodMoon). Décision mainteneur : sur BloodMoon, commande d'achat de BM$ ouvre la page officielle existante (URL à vérifier, pas inventée) ou une intégration web dédiée autorisée, sans activer l'achat natif bloqué ; aucune saisie de données de paiement dans le relais, aucun secret exposé, ne créditer qu'après confirmation autoritative du MoneyServer, rafraîchir le solde réel au retour. Pour les autres grilles, suivre leur service economy/helper et leurs règles ; ne jamais imposer le parcours BloodMoon. Aucun solde ni achat fictif ; sans service économie, afficher l'indisponibilité. Tests de sécurité du relais avant URL arbitraires publiques, notamment SSRF, résolution DNS et redirections, HTTPS et compatibilité HTTP historique explicitement traitée.
- [ ] **NET-09 (P1)** — EventQueueGet et capacités restantes nécessaires à inventaire, avatar, groupes, transactions, EEP, etc.
- [~] **NET-10 (P0 livraison publique)** — Zéro installation : transport navigateur HTTPS/WSS ou WebTransport avec terminaison adaptée au LLUDP OpenSimulator, CAPS/CORS, authentification, quotas et reconnexion. Comparer relais réseau léger et adaptation protocole ; mesurer charge/latence, obtenir accord avant tout hébergement. Le gateway Windows n'est pas une solution finale. Mode HTTPS opt-in : sessions isolées, quotas globaux, polling borné, assets compressés bruts vers worker JPEG2000 et cache IndexedDB côté navigateur ; voir docs/WEB-RELAY.md. Restent validation Apache, sécurité inter-VM, charge réelle et test live.

### Jalon B — Performance et fidélité géométrique (priorité actuelle)

- [x] **PERF-01** — WebGPU local, worker de scène, réutilisation des batches statiques, cache local borné, file d'assets priorisée et concurrency limitée.
- [x] **PERF-02** — Throttle LLUDP configurable, rayon de rendu réglable, priorisation caméra, annulations, backpressure et cache disque sans identifiants de connexion.
- [~] **PERF-03 (P0)** — Mesurer Alpha 10 en scène réelle. Vérifier durée de première connexion, temps avant environnement identifiable, textures 90 %, frame rate et fluidité caméra, charge CPU/RAM/GPU, trafic et taux d'échec. Comparaison Firestorm même PC/région/distance, cache froid puis chaud.
- [~] **PERF-04 (P0)** — Budget de triangles et LOD dynamiques : Alpha 10 privilégie les meshes, sculpts adaptatifs, diagnostic des déférés ; valider qu'aucune géométrie proche ne disparaît et que les LODs ne dégradent pas les scènes au premier plan.
- [ ] **PERF-05 (P0)** — Optimiser rebuilds du worker (950 ms observés Alpha 9) : cache par objet/forme, mises à jour incrémentales et spatiales, instancing/batching, culling caméra/frustum ; mesurer avant/après, ne reconstruire que la partie modifiée.
- [~] **PERF-06 (P1)** — Préchargement priorisé, gestion cache texture/mesh/LOD, mipmaps, compression et éviction GPU ; pas de régression mémoire, pas d'assets manquants silencieux.
- [ ] **PERF-07 (P1)** — HUD diagnostics FPS, frametime, mémoire, nombre de draw calls, triangles, erreurs par type, temps login/rez, transferts/s. Export local anonymisé pour comparaison.
- [ ] **PERF-08 (P1)** — Régions denses : bâtiments, magasins, forêt, avatars nombreux, meshes lourds. Tests de stabilité longs et simulation réseau lent ; mesurer aussi impact grid.

- [x] **GEO-01** — Terrain réel LLUDP/R32, dimensions variables en prévisualisation, relief local.
- [~] **GEO-02 (P0)** — Meshes statiques : LLSD, indices, positions, textures UV et LOD fournis ; vérifier affichage de toutes les instances, normals, winding, échelles et placement lié.
- [~] **GEO-03 (P0)** — Prims linéaires : cube, cylindre, triangle, taper, shear, twist, path cuts, hollow/profile cuts Alpha 10 ; améliorer correspondance exacte des UV et numéros de faces, profils triangulaires et holes.
- [~] **GEO-04 (P0)** — Évaluer et réutiliser les algorithmes éprouvés de LibreMetaverse.PrimMesher / Rendering.MeshFoundry et Firestorm ; prims à chemin circulaire/courbe (torus, tube, ring, sphere, cuts, hollow, radius offset, skew/revolutions/twist/taper et flexible prims). Portage/validation des algorithmes amont, fixtures de référence et comparaison réelle.
- [~] **GEO-05 (P0)** — Sculpties : RGB réel, seams, mirror/invert, LOD ; vérifier reconstruction, orientation, couture, UV, lissage et alpha ; comparaison globe et panneaux de Sandbox_BM.
- [~] **GEO-06 (P1)** — Transformations linksets parent/enfant, rotations, position et scale ; cas de liens imbriqués, mises à jour et mouvement, attachments/HUDs, visibilité et culling.
- [ ] **GEO-07 (P1)** — Textes flottants, noms, particules, texture animée/scroll, objets flexibles et media surfaces, scripts visuels.
- [ ] **GEO-08 (P1)** — Picking par face/objet, sélection, focus, collisions/mesures et affichage correct des surfaces proches. Les bounds sont seulement un diagnostic, jamais un substitut à une fonction terminée.

### Jalon C — Rendu graphique

- [~] **REN-01 (P0)** — Textures réelles JPEG2000 → PNG local ; paramètres par face (couleur, répétition, offset, rotation, fullbright) présents mais projection UV et mapping incomplets. Vérifier affiches lisibles, surfaces sans déformation, alpha et couleurs comparés à Firestorm.
- [~] **REN-02 (P0)** — Transparence : alpha par texture + face, OIT pondérée Alpha 9, opaque d'abord. Vérifier transparent/invisible, cutout/alpha-mask, blend, profondeur, occlusion, objets superposés, vitres et cheveux. Implémenter semantics matériaux Firestorm, distinction alpha mask/blend, seuil.
- [~] **REN-03 (P1)** — Terrain texturé réel ; mélange d'élévation simplifié. Rendu multi-textures/parcelles, transitions, UV et échelle exactes ; varregions.
- [~] **REN-04 (P1)** — Eau : hauteur réelle + horizon marin, teinte/brouillard EEP, Fresnel et carte normale réelle si disponible, directions de vagues animées localement ; restent réflexion/réfraction de scène, sous-marin et validation live.
- [~] **REN-05 (P1)** — EEP / WindLight : lecture bornée des tracks région, interpolation cyclique locale, sélection altitude avatar, soleil/lune approximatifs, couleurs, nuages via asset réel si disponible, lumière EEP des matériaux PBR/legacy et terrain texturé. Restent atmosphère et textures soleil/lune exactes, blend d'assets, parcelle/personnel, presets, mise à jour et validation live.
- [ ] **REN-06 (P1)** — Éclairage réaliste : normals lissées/plates, lumière directionnelle, lumière locale, attenuation, emissive/fullbright, gamma/espace colorimétrique cohérent, tonemapping.
- [~] **REN-07 (P1)** — Matériaux legacy : RenderMaterials, alpha par face, normal/specular maps avec UV propres et données linéaires intégrées au shader direct ; brillance legacy exacte, environnement, bump/shiny TE et comparaison réelle à compléter.
- [~] **REN-08 (P1)** — PBR/glTF : récupération ViewerAsset material_id, enveloppe binaire LLSD/glTF, baseColorFactor linéaire et texture de base, KHR_texture_transform UV0 et alpha mode intégrés ; shader GGX direct avec normal/ORM/emissive/occlusion, UV par carte et alpha/double face ; éclairage ambiant approximatif, probes/IBL, overrides ObjectMaterial et validation visuelle réelle restent à faire. Ne pas annoncer un rendu PBR complet.
- [ ] **REN-09 (P1)** — Ombres, antialiasing, AO si supportée, qualité/réglages GPU, profils de performances et fallback approprié.
- [ ] **REN-10 (P1)** — Caméra Firestorm : perspective, position/offset, orbite, pan/zoom, suivi, focus objet/avatar, mouselook, presets, raccourcis ; vérifier même angle et échelle dans les captures.

### Jalon D — Avatars et présence (indispensable, aucun avatar décoratif)

- [~] **AVA-01 (P0)** — Détection positions/UUID avatars, marqueur ellipsoïde temporaire ; remplacer ce marqueur par les données réelles.
- [ ] **AVA-02 (P0)** — Récupérer appearance, wearables, visual params, baked textures, attachments via protocoles/caps pertinents ; distinguer avatar classique et mesh.
- [ ] **AVA-03 (P0)** — Squelette riggé, weights, bind poses, skinning, formes/morphs, Bento ; rendu mesh body, tête, cheveux, vêtements réels, textures alpha.
- [ ] **AVA-04 (P1)** — Animations authentiques : marche, course, fly, sit, jump, AO, animations des scripts, interpolation, synchronisation.
- [ ] **AVA-05 (P1)** — Attachments riggés/non riggés, HUDs, points d'attache, visibilité, interaction ; rez/detach/attach.
- [ ] **AVA-06 (P1)** — Nom, display name, group title, profil, inspecter, context menu, positions autres avatars et distance.
- [ ] **AVA-07 (P1)** — Apparence, modifier tenue, changer outfit, rebake, sauvegarder état ; compatibilité OpenSimulator.

### Jalon E — Interface et commandes de référence Firestorm

- [~] **UI-01 (P1)** — Barre de menus actuelle (Avatar/Comm/World/Build/Content/Help/Advanced), commandes partiellement reliées. Inventorier menus et sous-menus de la version upstream choisie, leurs permissions, raccourcis et actions ; viser équivalence fonctionnelle de tous les groupes, y compris Développeurs.
- [~] **UI-02 (P1)** — Barre de statut/position, chat, barre d'outils et fenêtres déplaçables. Compléter navigation/home/back, favoris, recherches, monnaie, indicateurs, notification et états réseau.
- [~] **UI-03 (P1)** — Déplacement WASD/ZQSD, jump et panneaux de caméra ; ajouter marcher/courir/voler/s'asseoir/se relever, contrôles et gestes compatibles, souris et clavier.
- [~] **UI-04 (P1)** — Preferences graphiques de base ; reproduire les fonctions des catégories de référence (général, graphique, audio, chat, réseau, contrôle, caméra, confidentialité, notifications…), sauvegarde locale, restauration de valeurs.
- [~] **UI-05 (P1)** — Mini-map et Area Search prototypes sur objets reçus ; nom/description/propriétaire, filtres, survol, distances, avatars/objets, téléport/focus selon permissions.
- [ ] **UI-06 (P1)** — Barre d'outils personnalisable, menus contextuels objets/avatars/terrain/inventaire, raccourcis, fenêtres dockables, redimensionnement, état persistant.
- [ ] **UI-07 (P1)** — Inventaire interactions, fenêtres IM/groupes, profils, carte du monde, construction, capture d'écran, favoris, media, aide et notifications. Chaque bouton doit déclencher une vraie action ou être marqué non implémenté.
- [ ] **UI-08 (P1)** — Localisation FR/EN en priorité, autres langues ensuite, accessibilité clavier, focus, tailles et contraste. Ne pas investir dans une nouvelle identité avant la parité.
- [ ] **UI-09 (P2)** — Registre de parité des menus : pour chaque entrée upstream pertinente, référence, action web équivalente, état, raccourci, test et restriction OpenSim. Vérifier avec le mainteneur.

- [ ] **WEB-01 (P1)** — Service local de persistance navigateur versionné et profils appareil/grille/avatar : préférences graphiques/audio, raccourcis, dispositions, cache, migrations, export/import, suppression et quotas.
- [ ] **WEB-02 (P0 livraison publique)** — Connexion web HTTPS, profils mémorisés avec consentement, formulaire compatible gestionnaire de mots de passe ; étudier sessions durables sécurisées et révocables sans stocker de secret dans le stockage JS.
- [ ] **WEB-03 (P1)** — Historique TP, favoris, destinations, AO viewer réel (configurations, animations d'inventaire, état et réglages par avatar), journaux facultatifs et restauration après fermeture/mise à jour.
- [ ] **WEB-04 (P0 livraison publique)** — Recette navigateur zéro installation, persistance, isolation des profils, suppression, compatibilité, mesures réseau et comparaison fonctionnelle Firestorm. Synchronisation multi-appareils facultative, non présumée.

### Jalon F — Fonctionnalités OpenSimulator

- [~] **FUNC-01 (P1)** — Chat à proximité canal 0 en émission/réception ; historique, noms, whisper/say/shout, timestamps, survol, notifications, liens et traductions si applicable.
- [ ] **FUNC-02 (P1)** — IM privés, conversations de groupe et ad-hoc, notifications hors ligne, listes d'amis, présence, permissions, mute/block.
- [ ] **FUNC-03 (P1)** — Inventaire réel (dossiers, items, recherche, drag/drop, wear, rez, take, copy, move, delete, trash, permissions, library, outfits), notecards et landmarks.
- [ ] **FUNC-04 (P1)** — Carte monde, recherche de lieux/personnes/groupes, landmarks, coordonnées, parcelles/régions, téléport et historique.
- [ ] **FUNC-05 (P1)** — Construction : créer/modifier prims, position/rotation/scale, gizmos, sélection face, textures/materials, link/unlink, permissions, undo/redo, scripts, objets, parcelles.
- [ ] **FUNC-06 (P1)** — Script dialogue, llDialog, touches, menus scriptés, objets interactifs, sit targets, permissions de script et notifications ; tester le traducteur réel de Sandbox_BM sans données factices.
- [ ] **FUNC-07 (P1)** — Audio sons, streams parcelle, media et réglages audio ; voix WebRTC compatible BloodMoon/WolfVoice et OpenSimulator, proximité, 3D, mute, appels privés/groupes.
- [ ] **FUNC-08 (P2)** — Upload mesh, texture, animation, sons, cost/permissions, imports/exports autorisés, snapshots.
- [ ] **FUNC-09 (P1)** — Économie réelle (BM$ et autres grilles), solde, paiements et transactions, respect des options serveur et parcours d'achat externe lorsqu'imposé ; aucune transaction simulée présentée comme réelle.
- [ ] **FUNC-10 (P2)** — Marketplace, profils, groupes, rôles, notices, amis, événements, parcel/land management, estate tools pour utilisateurs autorisés, gestion grille.
- [ ] **FUNC-11 (P2)** — Gestures, AO, outils avancés utiles de Firestorm, debug settings et developer tools ; étudier compatibilité Web et OpenSimulator.

### Jalon G — Sécurité, livraison, maintenance

- [x] **SEC-01** — Gateway loopback et origine/CAPS allowlist, sessions bornées, opt-in explicite HTTP historique, cache local indépendant des mots de passe et URLs CAPS.
- [ ] **SEC-02 (P1)** — Audit avant diffusion publique : authentification, TLS, CORS/origin, CSRF, SSRF, ressources malformées, limites décompression/CPU/RAM/disque, données de cache et session, isolation et révocation. Préférer HTTPS ; test HTTP avec compte jetable.
- [ ] **SEC-03 (P1)** — Vérifier toutes les permissions d'action : modifier, prendre, donner, payer, upload, estate, identité et inventaire doivent être autorisés par le serveur ; ne pas contourner.
- [~] **REL-01** — CI Rust/WASM, Node, Python et Windows packaging, Pages, upstream-watch. Conserver builds reproductibles et version cohérente gateway/UI.
- [ ] **REL-02 (P1)** — Tests end-to-end automatisés mock + scénarios réels contrôlés, matrices Firefox/Chromium/Edge/WebGPU et OS, test absence WebGPU, packaging Windows/Linux/macOS selon ressources.
- [ ] **REL-03 (P1)** — Release versionnée, changelog, documentation utilisateur, mise à jour simple, retour arrière, validation de l'artifact avant annoncer disponible.
- [ ] **REL-04 (P2)** — Usage quotidien pilote, bug reports anonymisés, benchmark/scénarios de régression, montée en charge mesurée et plan de déploiement.
- [ ] **BRAND-01 (P3)** — **Identité visuelle Eclipse : reportée.** Seulement après acceptation de la parité Firestorm ; préserver toutes les fonctions, positions/ergonomie utiles, et décider avec le mainteneur.

### Travail interne en cours — moteur de géométrie LLVolume

Portage existant identifié dans Aurora (révision 7077644ac363dd1e0d289d390a2fd17e0941f577). Import direct des modules Rust de géométrie/sculpt et tests amont avec notices, plutôt que réécriture indépendante : profils/chemins, déformations, face IDs/UV, normales, sculpt map topologie, LOD. ABI WASM bornée et cache LRU local ; worker de scène branché sur ce moteur, normales des assets mesh conservées. Les tests Node locaux et la CI du commit [a9a50db](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/commit/a9a50db234cde1af0e2dc66dcac7bba538045caa) passent : 43 tests Rust, 14 tests Python et tests Node sur le vrai WASM compilé (formes courbes/creuses/coupées/déformées, faces, normales, UV, sculpt rectangulaire et miroir, cache et intégration scène). Projection planaire LLFace avec échelle non uniforme vérifiée. [CI #52311128529](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52311128529), [Windows #52311128612](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52311128612), [Pages #52311128485](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52311128485) réussis. Artifact Windows vérifié, interne uniquement : aucune nouvelle livraison utilisateur. Géométrie flexible au repos uniquement, simulation dynamique non branchée. Pas de validation graphique réelle à ce stade. Ne pas solliciter un test mainteneur avant les lots 1–3.

### Travail interne — matériaux par face (REN-01/02/07/08)

Passerelle : RenderMaterials POST ciblé par UUID (lecture seule), enveloppe XML LLSD/Zipped et limites 256 KiB ; ViewerAsset material_id pour PBR. Aucun GET de tous les matériaux, aucun PUT, aucun URL externe accepté par le décodeur. Quatre requêtes simultanées maximum comme auparavant, cache local borné et par profil. Le client décompresse le LLSD legacy avec limite, vérifie l'UUID renvoyé et décode l'enveloppe binaire Firestorm GLTF 2.0 1.0/1.1. Paramètres et cartes normal/specular/ORM/emissive/occlusion disponibles dans les structures, mais seuls base color/UV0/alpha sont appliqués à ce stade. Le worker associe le vrai matériau à chaque face, PBR prioritaire sur le fallback legacy ; alpha opaque, masque et blend distincts jusque dans le shader WebGPU. Les textures avec alpha mask ne doivent plus passer par la transparence pondérée sauf teinte legacy partiellement opaque. Un rendu incorrect de l'émission legacy ou des matériaux PBR sans overrides reste possible ; pas de parité déclarée. Test Python 6 cas transport/validation, tests Node assets et scene worker réussis localement. Un test de lecture de pixels du shader réel est ajouté à CI ; impossible de le lancer sur le poste de développement (binaire Chromium manquant). [Commit 425b77e](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/commit/425b77ea47f895bff37a1fdc8072b456d698d00b) : [CI #52481989156](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52481989156) réussie, 43 tests Rust, 20 tests Python, Node et WASM réels, **9 assertions de pixels WebGPU réels** sous Chrome (software GPU), [Windows #52481988977](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52481988977) et [Pages #52481988985](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52481988985) réussis. Build interne uniquement. Limite actuelle : requêtes legacy unitaires, à regrouper/mesurer avant région dense. Aucun nouveau service grille, aucun test utilisateur demandé.

### Travail interne — éclairage et cartes de matériaux

Références ajoutées par le mainteneur : [RadeWeb et Web_3d](docs/UPSTREAM-RESEARCH.md) ; veille étendue. Ne pas confondre conversion OAR et protocole en direct. Les scripts restent sur le simulateur ; les sons, animations et effets sont affichés localement quand les messages/assets correspondants sont pris en charge.

Shader matériau dédié : normales monde (correctes sous scale non uniforme), dérivées position/UV pour tangentes, données normal/ORM/spec/occlusion en UNORM linéaire et base/emissive sRGB ; mips et réduction GPU sans prémultiplier les canaux, limites mémoire/concurrence inchangées. Éclairage direct GGX/Smith/Schlick glTF, roughness/metallic, occlusion ambiante, emission, alpha opaque/masque/blend et double face ; legacy normal/spec/gloss/émission. Pas d'IBL/probes, pas d'ombres ni de fidélité EEP complète, pas d'overrides par face dynamiques ; l'ancien shader reste pour les faces sans matériau. Le nombre de batches, mémoire et trafic doivent être mesurés (stride matériau 56 octets vs 36, cartes supplémentaires chargées dans le même budget) ; pas de garantie de vitesse. Tests Node, sept tests Python matériaux locaux OK ; fixture de pixels WebGPU étendue, [commit e1a7fca](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/commit/e1a7fca4bceae0a4c12eded756b7ed0aa5875797) : [CI #52484013032](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52484013032) réussie, **43 Rust, 21 Python, Node/WASM et 18 assertions WebGPU (9 alpha + 9 lit material)**, sur Chrome logiciel ; [Windows #52484013386](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52484013386) (artifact vérifié) et [Pages #52484013084](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52484013084) réussis. GPU réels résidents et Sandbox_BM non vérifiés. Aucun service supplémentaire sur BloodMoon, aucun téléchargement mainteneur.

**EEP région (travail interne, REN-04/05/06)** : source ExtEnvironment/EnvironmentSettings, 5 tracks max, 128 clés max/track, champs filtrés et UUID valides ; temps local ancré sur la phase reçue, interpolation cyclique et SLERP des rotations, repli sur la couche inférieure disponible. GPU : sky gradient/ray, soleil/lune, cloud_id et normal_map demandés via la file d'assets existante (pas de changement de concurrence), Fresnel et brouillard de l'eau, ambient/sunlight sur shader matériau et terrain texturé. Rafraîchissement local au plus 5 Hz au repos, suspendu onglet masqué / déconnexion. Pas de rendu distant ; pas de soleil/lune texturés, étoiles exactes, PBR IBL, réfraction ni atmosphère EEP exacte ; faces simples sans matériau encore non éclairées par ce shader. Test local : 3 Python environment, 10 assertions Node + suites objets/assets OK. Fixture WebGPU enrichie, correction initialisation avant buffers/bindings. Les essais de démarrage avec canvas présenté (runs 52485983346, 52486289677) ont révélé un défaut du compositeur SwiftShader du runner (SharedImageBackingFactory/Device destroyed) ; le test a donc été adapté pour conserver le code compilé intact et lire les pixels d'une texture GPU hors écran. [Commit 76fc999](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/commit/76fc99990a1d8a31bdeeec2aec362257a233cbe1) : [CI #52486517122](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52486517122) verte, 43 Rust, suite Python/Node/WASM, 21 assertions pixels WebGPU (9 alpha + 9 lit + 3 environnement), premier vrai rendu hors écran confirmé (pixels ciel/terrain distincts). [Windows #52486517065](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52486517065) réussi, artifact 18128993237 disponible ; [Pages #52486517058](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52486517058) réussi. Présentation GPU réelle et Sandbox_BM non vérifiées ; aucun test mainteneur demandé.

**NET-10 pilote interne** : mode opt-in derrière proxy TLS (Host/Origin/proxy secret/HTTPS, limites, admission, anti-bruteforce, file par session et polling long), décodage JPEG2000 RGB/RGBA/gray dans worker client, upload direct RGBA et IndexedDB local borné ; aucun serveur BloodMoon modifié. Bibliothèque jpeg2000 1.1.3 épinglée Apache-2.0 avec licence incluse au build. Tests locaux Python et Node réussis ; commit [9f4fea7](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/commit/9f4fea7eba600bb29cb926de24892825d33d3e6a) : [CI navigateur](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52489832768), [Pages](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52489832719) et [Windows](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52489832848) verts après correction des lectures Uint8Array JPEG2000 et du nettoyage du profil Chromium. Benchmark synthétique 10/25/50 sessions, dernier passage sans erreur HTTP ni perte d'événement ; CPU combiné simulateur/clients/relais 19,9/55,2/98,2 % d'un cœur, non représentatif du trafic CAPS/TLS réel. Pilote proposé : 5 connexions, 8 transferts simultanés globaux, CPUQuota 50 % d'un cœur, MemoryMax 384 Mio. Aucune mesure sur BloodMoon à ce stade. Prochaine étape : diagnostic lecture seule Apache/ports/routage Robust VM, validation du chemin /eclipse et des routes sécurisées avant installation. Voir [WEB-RELAY.md](docs/WEB-RELAY.md) et templates dans deploy/. Pas de parité complète ni déploiement public avant recette et mesures.

## 5. Prochaine action concrète

**Adresse officielle et critère bloquant du prochain test mainteneur : `https://bloodmoonpack.com/eclipse`** (la variante `/eclipse/` peut être la cible canonique technique). Le prochain test utilisateur doit ouvrir le viewer directement à cette adresse, permettre la connexion réelle et le rendu local sans installation ni exécutable. Prioriser NET-10 et la validation de la charge avant la prochaine livraison groupée ; si une intervention serveur est indispensable, demander seulement celle-ci. Ne pas déployer de service sur BloodMoon avant validation sécurité, mesure de charge et accord explicite. GitHub Pages reste un aperçu statique sans login.

1. Repartir de main avec LLVolume intégré (commit technique a9a50db, CI verte) ; ne pas redemander les tests Alpha 11/12.
2. Priorité REN-01/02/07/08 : vérifier le nouveau shader direct et la qualité des cartes, traiter overrides PBR ObjectMaterial, éclairage indirect/IBL/probes, bump/shiny legacy, texture animation, lumières locales, optimiser lots et requêtes/cache. Les sources RadeWeb et Web_3d sont décrites dans docs/UPSTREAM-RESEARCH.md ; les dialogues, sons, animations et interactions live sont à traiter via LLUDP/CAPS, pas via conversion OAR. Références OpenSim `MaterialsModule.cs` (CAP RenderMaterials, POST XML LLSD avec tableau d’UUID binaires compressé dans `Zipped`, réponse ID/Material), `SOPMaterial.cs` (NormMap/SpecMap et alpha), `GetAssetsHandler.cs` (ViewerAsset `material_id`). Références Firestorm `llmaterialmgr.cpp`, `llmaterial.cpp`, `llgltfmateriallist.cpp` (enveloppe LLSD et JSON glTF, overrides). Vérifier formats exacts, limiter les requêtes, dédupliquer/cache local et tester les shaders avec fixtures ; ne pas simuler les propriétés absentes. Compléter aussi GEO-04/06 (simulation flexible dynamique, linksets, LOD et comparaison visuelle), sans déclarer la géométrie complète sur la seule foi de la CI.
3. Dans le même cycle de livraison, compléter les matériaux legacy/PBR, alpha et éclairage ainsi que l'environnement terrain/eau/EEP (lots 2/3). Corriger les erreurs d'assets par catégorie et contrôler budgets/performances en continu.
4. Mettre en place les tests automatiques de rendu WebGPU et la comparaison de scènes reproductibles. Poursuivre les commits et CI internes jusqu'au seuil de livraison, sans sollicitation systématique du mainteneur.
5. Présenter un seul build Windows vérifié lorsque les trois lots sont prêts pour une validation terrain significative, ou expliquer précisément un blocage nécessitant son intervention. Préparer alors un test froid/chaud et comparatif Firestorm, groupé. Les avatars suivent ; ne pas décorer l'interface en attendant.

## 6. Procédure de validation / reprise

- Distinguer compilation/test CI interne, validation technique du jalon, et livraison au mainteneur. Un commit ou une compilation intermédiaire ne constitue pas une livraison utilisateur. Ne demander une intervention du mainteneur que selon la cadence définie au §1.

- Toujours lire ce fichier, `AGENTS.md`, `README.md`, `docs/ARCHITECTURE.md` et les commits récents sur la branche principale. Ne pas repartir d'un ancien prototype local ; vérifier le HEAD distant.
- Localiser les sources : `gateway/` (réseau, assets, packaging), `web/objects.mjs` (prims, transforms, batches, LOD), `web/assets.mjs` (LLSD mesh et file d'assets), `web/sculpt.mjs`, `web/scene-engine.mjs` / `scene-worker.mjs`, `web/viewer.mjs` (rendu), `web/terrain.mjs`, `web/live.mjs`, `web/workspace.mjs` / `index.html` / `style.css`, `crates/eclipse-core` (Rust/WASM).
- Exécuter les tests adaptés : `cargo test --locked --manifest-path crates/eclipse-core/Cargo.toml`, `bash scripts/build.sh`, `node scripts/test-math.mjs`, `node scripts/test-terrain.mjs`, `node scripts/test-assets.mjs`, `node scripts/test-objects.mjs`, `python -m unittest discover -s gateway -p 'test_*.py'`.
- Pour une nouvelle version exécutable : aligner `VERSION` gateway, vérification de version dans le client, About/footer, README. Vérifier les workflows et récupérer le lien du run Windows **du bon commit**. Ne pas annoncer un build terminé avant succès et présence de l'artifact.
- Installer en extrayant l'archive entière dans un dossier distinct, arrêter l'ancienne passerelle (Ctrl+C), lancer `EclipseGateway.exe` selon les paramètres de grille approuvés par le mainteneur, ouvrir `http://127.0.0.1:8765/`. Garder le cache par défaut pour le test chaud. Le login HTTP historique ne protège pas le hash : compte test et consentement, préférer HTTPS.
- Protocole comparatif : même PC, navigateur, région, avatar, position, caméra/draw distance, réglages aussi comparables que possible. Faire cache chaud et cache froid séparément (ne pas effacer le cache sans accord ; utiliser un profil/cache test). Capturer à intervalles réguliers et relever les outils de performance. Comparer image et métriques Firestorm sans promettre d'avance un délai ou des FPS.
- À chaque session de développement, ajouter au journal ci-dessous version, commit/run, tâches, résultat tests, défauts connus, retour terrain (ou « en attente ») et prochaine action. Aucun secret, mot de passe, token, log non expurgé ou asset de résident dans le dépôt public.

## 7. Suivi Firestorm et upstreams

Le workflow [Upstream Review Watch](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/workflows/upstream-watch.yml) tourne chaque lundi et à la demande : Firestorm, Aurora, OpenSimulator, LibreMetaverse, Second Life Viewer et wgpu, ainsi que RadeWeb et Web_3d. Il collecte des références, **pas** des mises à jour automatiques.

- [x] **UP-01** — Workflow de veille hebdomadaire existant.
- [ ] **UP-02 (P1)** — Choisir et noter une version Firestorm de référence récente compatible OpenSim ; inventorier menus, capacités, rendu et nouvelles fonctions. La capture 7.2.2 n'est qu'un témoin.
- [ ] **UP-03 (P1)** — Après chaque nouvelle version upstream, lire release notes/diff, distinguer fonctionnalités OpenSim et spécifiques Second Life, classer sécurité/compatibilité/performance/nouvelles fonctions. Ajouter des tâches datées, référence amont, tests, priorité et état ; adapter régulièrement.
- [ ] **UP-04 (P1)** — Tenir matrice de compatibilité et provenance/licences des ports ; pas de fusion aveugle, pas de copie d'artwork non autorisé, conserver NOTICE.
- [ ] **UP-05 (P1)** — Formaliser les versions de compatibilité Eclipse et les écarts résiduels ; garder une queue de mise à jour traitée à chaque cycle.

- [ ] **UP-06 (P0)** — LibreMetaverse : référentiel [cinderblocks/libremetaverse](https://github.com/cinderblocks/libremetaverse) (BSD-3-Clause). Source revue : [MeshFoundry](https://github.com/cinderblocks/libremetaverse/tree/0467e399ed59c8b083f15e48ccf7562dccc1b4fe/LibreMetaverse.Rendering.MeshFoundry), [PrimMesher](https://github.com/cinderblocks/libremetaverse/tree/0467e399ed59c8b083f15e48ccf7562dccc1b4fe/PrimMesher), ObjectManager, AppearanceManager, EnvironmentManager, InventoryManager, transport/CAPS. MeshFoundry génère maillages facettés de prims/sculpts/meshes, UV/normals et données de skinning. Examiner l'option .NET/WASM client pour réutiliser directement les bibliothèques portables (mesurer poids/runtime/compatibilité), ou porter les algorithmes autorisés dans le worker Rust/WASM. Évaluer un gateway local LibreMetaverse pour le protocole si pertinent, sans calcul de rendu sur le serveur grille. Comparer par fixtures les résultats à Firestorm et aux données OpenSimulator. Ne pas remplacer prématurément le client fonctionnel ; prioriser GEO-04, AVA-02/03 et protocole/inventaire selon résultats. Ajouter les notices des fichiers réellement réutilisés.

Format d'entrée : date | upstream/version/commit | changement | pertinence OpenSim/Web | tâche | test/état.

## 8. Journal de reprise

| Date / version | Livraison | Validation réelle / limite | Suite |
|---|---|---|---|
| 28/12/2026 Alpha 1–3 | WebGPU, terrain R32/LLUDP, connexion réelle, objets basiques, mouvement, chat, menus | Terrain et login vus par le mainteneur ; rendu très rudimentaire | Assets |
| 28/12/2026 Alpha 4–5 | CAPS, textures/meshes statiques, cache et file d'assets | Objets/textures arrivent, très lentement | Débit, diagnostics |
| 28/12/2026 Alpha 6–7 | Throttle, draw distance, worker, batches, annulation | Chargement lent et erreurs Windows ; correction de déconnexions locales | Sculpties, délais |
| 28/12/2026 Alpha 8–9 | Sculpties, prims linéaires, backpressure/cache, transparence pondérée | Meilleur chargement ; toujours beaucoup de bounds, avatar non rendu, erreurs résiduelles | Géométrie réelle |
| 28/12/2026 Alpha 10 | LODs, budget géométrie, creux/coupes, optimisation, diagnostic bounds — commit 1d0690c | CI, Windows, Pages OK ; live partiel confirmé, voir compteurs ci-dessus | Sculpties, lointain, mer/EEP, test froid |
| 28/12/2026 Alpha 11 | Horizon marin, snapshot environnement, qualité/LOD/sculpt, diagnostic erreurs, veille LibreMetaverse | 13 tests Python + Node et syntaxe OK ; CI, Windows et Pages réussis ; rendu WebGPU live à vérifier | Test froid, GEO-04 via LibreMetaverse et Firestorm |
| 28/12/2026 Alpha 12 | Texture budget, mipmaps, diagnostics matériaux et formes, formes circulaires simples, références amont | Node + 14 tests Python OK ; CI/Windows/Pages OK, artifact vérifié ; live à confirmer | Test Alpha 12 facultatif ; lots 1–3 groupés |

| 28/12/2026 — méthode | Décision mainteneur : arrêter les micro-livraisons utilisateur | Documentation uniquement ; aucun nouveau build demandé | Lots géométrie, matériaux, environnement ensemble avant prochaine validation |

| 29/12/2026 — géométrie interne | Commit a9a50db : import Rust Aurora LLVolume, bridge WASM, cache borné, normales mesh et sculpties, UV planaires | 43 tests Rust, 14 Python, Node et WASM OK ; CI/Windows/Pages réussis ; GPU et Sandbox_BM non vérifiés ; aucun test utilisateur demandé | Matériaux legacy/PBR, environnement et validation GPU ; compléter linksets/flexible |

| 29/12/2026 — exigences web | Zéro installation obligatoire, préférences et historique TP/AO persistants, connexion rapide sécurisée, profils séparés | Documentation seulement ; stockage et transport final non implémentés ni testés | NET-10, WEB-01 à WEB-04 ; conserver la livraison groupée des lots 1–3 |

| 29/12/2026 — matériaux internes | CAPS RenderMaterials et ViewerAsset material_id, décodage client, baseColor/UV0 PBR et alpha réel par face, fixture WebGPU | Commit 425b77e ; CI, Windows, Pages OK ; 43 Rust, 20 Python, Node/WASM et 9 assertions de pixels GPU OK ; pas de test live demandé | Normal/specular/ORM et éclairage, overrides, environnement et mesure des requêtes |

| 29/12/2026 — éclairage interne + sources | Shader direct GGX, normal/ORM/specular/emissive/occlusion, données linéaires, UV et alpha, veille RadeWeb/Web_3d | Commit e1a7fca : CI/Windows/Pages OK, 43 Rust, 21 Python, Node/WASM et 18 assertions pixels WebGPU OK ; pas de test live demandé | Overrides, éclairage indirect et environnement, mesures, puis sons/dialogues/animations par protocole |

| 29/12/2026 — EEP région interne | Cycle, tracks altitude, sky/water et éclairage réel de région (approximations documentées), test de démarrage complet | Commit 76fc999 : CI/Windows/Pages OK, 21 assertions WebGPU + démarrage/rendu GPU hors écran OK ; canvas présenté non vérifiable sur le runner, live non testé | Atmosphère/éclairage indirect, matériaux et avatar, transport HTTPS sans installation |

| 29/12/2026 — adresse officielle | `https://bloodmoonpack.com/eclipse` remplace `/eclipse-viewer` ; prochain test directement sur cette URL, sans installation | Exigence documentée ; aucun déploiement effectué | Priorité NET-10 (connexion navigateur sécurisée, charge mesurée), puis livraison groupée |

| 29/12/2026 — transport web | Relais HTTPS multi-session opt-in, JPEG2000 et cache côté résident ; templates Apache/systemd | Tests locaux et trois CI OK (9f4fea7) ; aucun déploiement | Vérification hôte, sécurité réseau, mesure de charge, test réel /eclipse |

**Règle de fin de session :** mettre à jour ce journal et la checklist dans le même dépôt. Les prochains chats ne doivent pas dépendre de la mémoire de conversation.





