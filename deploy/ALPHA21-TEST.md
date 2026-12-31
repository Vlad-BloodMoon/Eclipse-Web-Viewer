# Alpha 21 — candidat BloodMoon
Alpha 20 est encore installé et sa recette visuelle a échoué.
Le correctif a passé les deux jobs de la CI [52970917014](https://github.com/Vlad-BloodMoon/Eclipse-Web-Viewer/actions/runs/52970917014) sur a7dd4ea66b7c03773b84b09263998ba89538c278, dont le navigateur avec 574 UUID mesh et environ 199 Mio de transferts simulés.
- NoGeometry : conserver les slots vides et ne pas interrompre le transfert vers le worker ; test LLSD binaire et structuredClone.
- Rattrapage des livraisons manquantes et continuité de la file ; protection LOD des grandes surfaces proches.
- Démarrage neutre, sans afficher la région de démonstration avant le splash.
La CI de cette branche doit à son tour réussir avant installation. Le château réel, la vitesse réelle, l'EEP, les avatars, les anomalies Freeland4 restent à valider ou à développer. Le test simulé n'est pas une preuve de parité.
Installation : archive du run réussi de cette branche, SHA256SUMS + COMMIT.txt, dossier neuf, sudo bash deploy/update-bloodmoon-pilot.sh depuis candidate ; sauvegarde et rollback existants. Seul Eclipse et son relais existant sont mis à jour. Ctrl+F5 ; pied de page World Alpha 21. Retour arrière avec deploy/rollback-bloodmoon-pilot.sh et chemin de sauvegarde imprimé.
Recette unique : connexion Welcome, laisser se stabiliser, vérifier que les murs et le château apparaissent ; constater le temps de chargement, sans répéter les tests cache. Si incomplet, une capture de World info et du monde suffit.
