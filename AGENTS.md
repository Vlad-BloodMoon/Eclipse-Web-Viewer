# AGENTS.md — Eclipse Web Viewer

## Reprise
Lire d'abord [HANDOFF.md](HANDOFF.md), [TODO.md](TODO.md), [README.md](README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Vérifier HEAD GitHub de la branche active annoncée dans HANDOFF, pas main par défaut, et run CI/commit du dernier pilote. Au 31/12/2026 : dev/alpha21-pilot candidat, Alpha 20 livré 1de364b ; l'utilisateur est connecté, château toujours incomplet. Ne jamais partir d'un ancien dossier sans contrôle. Maintenir les documents à chaque session, y compris défauts observés et prochaine action.

## Produit
Viewer web généraliste OpenSimulator à parité fonctionnelle avec Firestorm : objets réels et vrai monde, menus/paramètres, ergonomie et usages, sans fausses fonctions. Eclipse garde une interface visuellement distincte, ressources autorisées, licences compatibles et notices conservées. Pas de reproduction d'artwork propriétaire. Ne pas remplacer un problème de rendu par un décor ou un avatar fictif.

## Contraintes
WebGPU/WASM et workers sur le client ; relais HTTPS léger existant, pas de rendu serveur, pas de nouvelle instance Firestorm, pas de streaming vidéo. URL pilote https://bloodmoonpack.com/eclipse/ ; zéro installation, Windows/Pages pour dev ou aperçus. Pas de modification Robust/régions/Apache/voix/service/secrets ni hausse du plafond global serveur sans accord. Conserver autorisations, sessions, allowlists et protection SSRF, aucun secret/assets privés publiés. Pas de quota arbitraire de nombre d'assets : limites de concurrence et mémoire résidente raisonnées, LOD/cache évictables. Presets personnels et environnement partagé authentique, fallback OpenSim sans EEP ; persistance locale sécurisée des préférences, cache, historique/AO par grille/avatar, gestionnaire de mots de passe (pas de stockage JS de secrets). Multi-grilles/HG à terme.

## Méthode de travail et recette
- Français, tutoiement. Mickaël ne souhaite ni micro-avancées ni installation par petite correction. Priorité P0 actuelle : château/mesh pending incohérent, vitesse à froid/chaud, EEP, géométrie Freeland4 ; corriger le flash terrain démo dans le lot.
- Développer réellement : observer, lire les sources propres/amont, isoler cause, fixture, correctif, tests locaux et CI complets. Mesurer vs versions précédentes avec mêmes conditions. Une CI verte ne démontre ni fidélité ni vitesse live. Ne pas redemander les mêmes tests, ne promettre aucun gain non démontré ni travail en arrière-plan entre deux réponses. Version consolidée uniquement ; une seule intervention ciblée si nécessaire.
- Chaque lot : actualiser HANDOFF/TODO/README (version, branche, commit/run, résultats réels vs mock, limites, décisions, prochain jalon). Documenter les anomalies, ne pas marquer comme validé sans preuve. Ne pas merger aveuglément main.
- Livraison : aligner client/relais/fixture/version, CI complète, confirmer artifact du bon commit, contrôle SHA256/COMMIT.txt, fournir un bloc de commande unique Robust VM utilisant dossier neuf/API ZIP (éviter l'ancien problème gh run download path traversal), update et rollback du pilote. Pas de déploiement automatique. Vérifier actualité du run, ne pas annoncer archive disponible tant que non confirmée.
- Documentation seule : commit [skip ci] sur branche de travail, ne pas déclencher une nouvelle livraison. Maintenir pointeurs sur main si nécessaire pour retrouver la branche active.
