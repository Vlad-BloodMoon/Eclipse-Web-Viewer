# Références supplémentaires — 29 décembre 2026

Références signalées par le mainteneur. Elles complètent Firestorm/Aurora/LibreMetaverse/OpenSimulator ; ne pas remplacer le rendu réseau temps réel par un export OAR.

## RadeWeb

- [Commit fe989a5352](https://github.com/Vlad-BloodMoon/RadeWeb/tree/fe989a5352c7cc3b1908d50be91f968132a94620) : .NET 8, LibreMetaverse, SignalR, SQLite, un client par compte côté serveur.
- [Core/WebRadegastInstance.cs](https://github.com/Vlad-BloodMoon/RadeWeb/blob/fe989a5352c7cc3b1908d50be91f968132a94620/Core/WebRadegastInstance.cs) : abonnements ScriptDialog/ScriptQuestion, IM de groupe/privés, invitations, teleport, inventaire et wearables. [Hubs/RadegastHub.cs](https://github.com/Vlad-BloodMoon/RadeWeb/blob/fe989a5352c7cc3b1908d50be91f968132a94620/Hubs/RadegastHub.cs) : échanges navigateur temps réel.
- Utile comme référence de protocole et de comportement pour FUNC-02/03/06, NET-06/09, AVA-02 et WEB-03. Les sessions serveur, la persistance SQLite et le modèle multi-bot **ne sont pas** l'architecture cible : mesurer une éventuelle passerelle avant décision. Aucun code importé ; README évoque la licence Radegast mais LICENSE, LICENSE.md et LICENSE.txt non trouvés à la révision inspectée. Confirmer les droits avant toute réutilisation de code.

## Klaatou / Web_3d

- [Commit ebc0514b8](https://github.com/Klaatou/Web_3d/tree/ebc0514b8c6acc28625a50d34c06a80045aa13944), [licence MIT](https://github.com/Klaatou/Web_3d/blob/ebc0514b8c6acc28625a50d34c06a80045aa13944/LICENSE). [README](https://github.com/Klaatou/Web_3d/blob/ebc0514b8c6acc28625a50d34c06a80045aa13944/README.md) : OAR -> GLB (convoar + corrections) -> three.js, tuiles, présence facultative, sons, lumières, particules, objets animés, portes, textures animées. Le sandbox BloodMoon a servi de scène démonstratrice PBR selon le README.
- [tools/oar2glb.py](https://github.com/Klaatou/Web_3d/blob/ebc0514b8c6acc28625a50d34c06a80045aa13944/tools/oar2glb.py) : `pbr_slots`, `Pbr.materiau`, `pbr_matovrd`, `pbr_transform` pour 4 slots et overrides de matériaux ; ORM : occlusion R, roughness G, metallic B (glTF). `LslScript` et classes spécialisées jouent certains scripts LSL pendant la conversion dans une simulation réduite ; `f_llPlaySound`, `f_llLoopSound`, `f_llStartAnimation`, `f_llStopAnimation` et extraction d'événements/effets, pas preuve d'un viewer live complet ni de rigging d'avatar complet. Référence également pour UV sculpt, lumières et animations de textures.
- GEO-07/FUNC-06/07 : dans Eclipse **les scripts LSL restent exécutés par le simulateur**. Lire leurs messages LLUDP/CAPS (dialogues, ScriptQuestion, SoundTrigger/AttachedSound, ObjectUpdate/texture anim, AvatarAnimation etc.) et restituer les effets authentiques, avec interaction et permission serveur ; ne pas interpréter le code LSL résident ni reproduire un inventaire exporté. Les sons seront joués sur le client avec Web Audio, assets autorisés, gain spatial et politique autoplay ; animations d'avatar exigent data de skin/animation et squelette riggé (AVA-03/04). Aucun code ni asset Web_3d importé dans ce changement.
- REN-07/08 : les slots identifiés confortent les textures linéaires normal/ORM et sRGB base/emissive ; les overrides OAR et protocole live ne sont pas interchangeables, vérifier ObjectMaterial côté viewer/OpenSim. Comparer les résultats géométriques/visuels à la vraie scène Firestorm, sans utiliser les GLB d'un autre projet comme ersatz de rendu live.
- PERF-05/08 : regarder le chargement progressif/tuiles, traiter les objets live via index spatial, budget et cache client plutôt que générer des exports serveur.

Le workflow Upstream Review Watch est étendu aux deux projets. Veille documentaire seulement, pas de fusion automatique.
