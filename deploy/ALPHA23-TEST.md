# Alpha 23 — BloodMoon candidate
Alpha 22 installé selon retour de recette : lune visible, déformations améliorées, marche saccadée, eau et caméra encore non validées. Alpha 23 cible mouvement et caméra uniquement; ne pas annoncer l'eau comme corrigée.

## Recette réelle après CI verte
1. Garder le cache activé et se connecter à BloodMoon_Welcome. Vérifier la lune, le château, l'absence de régression de chargement à chaud.
2. En vue arrière, avancer, reculer, tourner, s'arrêter. Comparer les mouvements avec Firestorm sur la même région; noter une lenteur physique distincte d'une saccade de caméra. Vérifier que le marqueur local suit la position.
3. Activer Run (ou Ctrl+R), avancer, désactiver Run, comparer la vitesse. Activer Fly (ou Home), monter Page Up, relâcher pour rester en vol, descendre Page Down, désactiver Fly pour atterrir dans une zone autorisant le vol. Le simulateur reste autorité; aucun contournement des règles de vol.
4. Caméra : M / Échap, molette vers la première personne, clic-glissé pour orbiter, Maj-glissé pour pan, boutons de déplacement du panneau. En déplacement, recentrage si le suivi avatar est activé. Tester à nouveau la lune. Caméra, avatars réels, animations et eau n'ont pas encore la parité complète.
5. Conserver les préférences et le cache; aucun effacement nécessaire. En cas de régression majeure, utiliser le script de rollback fourni.

Ne déployer que le paquet du commit exact dont tous les jobs GitHub Actions sont réussis. Vérifier SHA256SUMS avant extraction et installation.
