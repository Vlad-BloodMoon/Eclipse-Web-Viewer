# Alpha 23 — mouvement et pose

**Alpha 23 — paquet vérifié, à installer pour recette** : [CI 52983161592](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52983161592) entièrement réussie (build et WebGPU, dont dense/Welcome, cache, commandes run/fly et caméra). Code exact `6fc7ad55fdb9e3fc435ff298e7ee2c306af163cb`. Artifact `eclipse-alpha23-bloodmoon-pilot`, ID `18337322310`. Alpha 22 reste installé jusqu'à confirmation. Alpha 23 cible mouvement/pose/caméra; eau non corrigée. Vérifier COMMIT.txt et SHA256SUMS avant installation.


Candidat Alpha 23 : `dev/alpha23-pilot`, à livrer uniquement après CI complète. Alpha 22 installé et testé par Mickaël. Lune visible et déformations améliorées, marche trop lente et saccadée, caméra à approfondir, eau non satisfaisante.

## Correctifs
- Lecture directe du full/terse de l'avatar local (UUID puis ID local), uniquement circuit racine. Le pipeline scène peut conserver sa cadence adaptative. Avatar assis : repli sur la résolution de linkset du worker.
- Interpolation des positions reçues, jamais de déplacement extrapolé; réinitialisation pour grands sauts. Marqueur de diagnostic séparé du rebuild des objets et masqué en première personne.
- Contrôles HTTP 80 ms, AgentUpdate actif 80 ms; FAST_AT/LEFT/UP, SetAlwaysRun (Low 88), FLY (0x2000). Relâcher les directions sans couper le vol; retour marche/atterrissage explicites. Le simulateur valide les déplacements, restrictions de vol, collisions et physique.
- Course (bouton/Ctrl+R), vol (bouton/Home), Page Up/Down, espace pour saut. État de mode demandé et non confirmation serveur. Caméra : M / Échap, zoom première personne à la molette, pan écran avec Maj-glissé ou boutons, recentrage en mouvement si suivi activé.

## Validation
40 tests Python réussis localement, suites JS de navigation et objets réussies. CI navigateur/GPU et test dense à exécuter. Ne pas déployer avant CI du paquet réussie. Pas encore de mesure de la vitesse ou de fluidité réelle BloodMoon. Caméra avancée, suivi des autres avatars, animations, eau et EEP complet restent à faire.
