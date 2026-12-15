# Politique de confidentialité / Privacy policy

*Version du 8 décembre 2026 / Version of December 8, 2026*

## Français

LoggedIn est un gestionnaire de connexions à distance qui fonctionne entièrement sur votre PC. Il n'a pas de compte, pas de serveur à lui, pas de télémétrie et pas de publicité.

**Données stockées sur votre PC**
- Le coffre (connexions, identifiants, clés SSH, empreintes des serveurs) est chiffré en AES-256-GCM avec une clé dérivée de votre mot de passe maître. Il ne quitte jamais votre PC, sauf si vous l'exportez vous-même.
- Les réglages et le journal des connexions restent aussi sur votre PC.
- Les captures d'écran ne sont prises que lorsque vous cliquez sur le bouton de capture. Elles sont enregistrées dans `Images\LoggedIn` et copiées dans le presse-papiers, sans être envoyées nulle part.

**Connexions réseau faites par LoggedIn**
- **Vers les serveurs que vous ouvrez** (SSH, RDP, VNC, web, Telnet), avec les identifiants que vous avez choisis.
- **Indicateurs de disponibilité** : une simple ouverture de connexion TCP vers les hôtes de votre coffre, pour afficher le point vert ou rouge (désactivable : « Vérifier la disponibilité des serveurs »).
- **Découverte** : le scan réseau et la lecture d'Active Directory ne se lancent que si vous les demandez.
- **Mises à jour** : au démarrage, puis toutes les X minutes selon le réglage « Vérifier aussi pendant l'utilisation » (toutes les heures par défaut), LoggedIn lit le fichier `latest.json` des Releases publiques du projet sur github.com. GitHub voit alors votre adresse IP à chaque vérification, comme pour toute page web. Ces contrôles se désactivent dans Paramètres > Général > « Rechercher les mises à jour au démarrage » (la vérification pendant l'utilisation peut aussi être réglée sur « au démarrage seulement »).

Aucune autre donnée n'est envoyée, à personne.

**Redirections RDP** : le partage du presse-papiers, du son, des lecteurs et de l'imprimante se règle dans Paramètres > Bureau à distance. Les lecteurs et l'imprimante sont désactivés par défaut.

Questions : ouvrez une issue sur https://github.com/Kyriann/LoggedIn/issues.

## English

LoggedIn is a remote connection manager that runs entirely on your PC. It has no account, no server of its own, no telemetry and no advertising.

**Data stored on your PC**
- The vault (connections, credentials, SSH keys, server fingerprints) is encrypted with AES-256-GCM, using a key derived from your master password. It never leaves your PC unless you export it yourself.
- Settings and the connection log also stay on your PC.
- Screenshots are only taken when you click the screenshot button. They are saved to `Pictures\LoggedIn` and copied to the clipboard, and are never sent anywhere.

**Network connections made by LoggedIn**
- **To the servers you open** (SSH, RDP, VNC, web, Telnet), with the credentials you chose.
- **Availability indicators**: a plain TCP connection attempt to the hosts in your vault, to show the green or red dot (can be turned off: "Check server availability").
- **Discovery**: network scans and Active Directory reads only run when you ask for them.
- **Updates**: at startup, then every X minutes according to the "Also check while in use" setting (every hour by default), LoggedIn reads the `latest.json` file from the project's public Releases on github.com. GitHub then sees your IP address at each check, as with any web page. Turn these checks off in Settings > General > "Check for updates on startup" (the in-use check can also be set to "on startup only").

No other data is sent to anyone.

**RDP redirection**: clipboard, sound, drive and printer sharing are set in Settings > Remote desktop. Drives and printers are off by default.

Questions: open an issue at https://github.com/Kyriann/LoggedIn/issues.
