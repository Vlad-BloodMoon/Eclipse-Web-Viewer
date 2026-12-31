# AGENTS.md — Eclipse Web Viewer

> **Reprise active / active development (31 décembre 2026):** lire d'abord [HANDOFF.md sur dev/alpha20-pilot](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/blob/dev/alpha20-pilot/HANDOFF.md), [TODO.md](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/blob/dev/alpha20-pilot/TODO.md) et [AGENTS.md](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/blob/dev/alpha20-pilot/AGENTS.md) de cette branche. Alpha 20 (code livré 1de364b, [CI 52968385898](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52968385898)) est installé sur BloodMoon mais le château reste incomplet : recette NON VALIDÉE. Ce fichier sur main est historique, ne pas reprendre depuis main par défaut. Aucun code ni déploiement n'est modifié par ce pointeur.

## Reprise obligatoire
Avant toute modification, lire [TODO.md](TODO.md) (objectif, état détaillé, backlog, journal et prochaine action), [README.md](README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), vérifier le HEAD de `main` et les derniers résultats CI. Le dépôt GitHub public est la source de vérité, pas un ancien dossier local ni un historique de chat.

## Direction produit
La phase en cours vise le **clone web fonctionnel de Firestorm** : rendu de la vraie scène OpenSimulator, parité des fonctions et de l'ergonomie avec Firestorm, sans nouvelle identité graphique Eclipse avant acceptation de la parité par le mainteneur. Réutiliser uniquement les sources/ressources autorisées, avec notices et licences compatibles ; respecter les droits sur marques et éléments tiers. Ne pas produire de fonctionnalité fictive, de rendu décoratif ou de bouton actif sans implémentation.

## Architecture et contraintes
WebGPU/WASM et traitements sur le poste client. Pas de rendu distant ou streaming, pas de service de plus sur BloodMoon sans accord. Conserver les protections réseau, sessions et permissions. La livraison publique doit fonctionner depuis une URL HTTPS sans exécutable, extension ni installation obligatoire ; gateway Windows uniquement pour développement. NET-10 est bloquant avant diffusion publique et avant le prochain test mainteneur, qui doit se dérouler directement à `https://bloodmoonpack.com/eclipse` avec connexion réelle sans installation. La variante `/eclipse/` est acceptable comme redirection technique. Préserver préférences, historique TP, AO et profils par grille/avatar entre sessions (WEB-01 à WEB-04) ; ne jamais stocker de secrets réutilisables dans le stockage JS. Toute éventuelle session persistante doit être sécurisée et révocable. Public Github Actions ; suivre les évolutions de Firestorm et autres upstreams comme décrit dans TODO.md. Ne jamais publier de secrets ni d'assets privés.

## À chaque session
1. Identifier la ou les tâches TODO concernées et la preuve de leur état actuel.
2. Lire l'implémentation et les sources de référence appropriées ; tester et mesurer.
3. Assurer version, compteurs, tests, documentation et notices cohérents.
4. Mettre à jour TODO.md (statuts, résultats, versions/commit/run, limitations, retour terrain ou attente, prochaine étape). Ne jamais déclarer une fonctionnalité complète sur le seul fait qu'elle compile.
5. Respecter la cadence de livraison définie dans TODO.md : commits et CI intermédiaires internes, pas de test utilisateur à chaque correction. Prochaine livraison groupée après les lots géométrie, matériaux et environnement ; Alpha 12 facultative. Avant livraison vérifiée, vérifier les critères de validation du jalon, compilation Windows et artifact du bon commit ; fournir alors le lien exact. Signaler les limites et toute décision non validée. Si une validation réelle est indispensable avant le jalon, justifier le blocage et ne demander qu'une intervention ciblée.

Les documents de référence sont maintenus en priorité dans le dépôt pour être accessibles depuis un nouveau chat.
