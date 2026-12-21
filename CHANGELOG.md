# Notes de version / Release notes

Chaque version publiée reprend sa section ci-dessous comme notes de version (page Releases et fenêtre de mise à jour).
Each published version uses its section below as release notes (Releases page and update window).

Dans chaque section, les lignes en français d'abord, puis les mêmes en anglais : la fenêtre de mise à jour n'affiche que la langue choisie.
In each section, French lines first, then the same in English: the update window only shows the chosen language.

## 0.7.23

- Bureau à distance (RDP) : moteur mis à jour, avec un renforcement de la sécurité (mots de passe effacés de la mémoire après usage) et des corrections du presse-papiers Windows.
- SSH : composants mis à jour.
- Remote Desktop (RDP): engine updated, with security hardening (passwords wiped from memory after use) and Windows clipboard fixes.
- SSH: components updated.

## 0.7.22

- Le bouton (i) ouvre une fenêtre « À propos » : version, date de publication, auteur et lien vers la page des versions.
- The (i) button opens an "About" window: version, release date, author and a link to the releases page.

## 0.7.21

- Boutons Snippets et Fichiers : toujours visibles, grisés avec une explication quand ils ne sont pas disponibles. Après l'envoi d'un snippet, on peut taper directement dans le terminal.
- Menu Snippets : les dossiers se déplient et se replient (état mémorisé).
- Snippets and Files buttons: always visible, greyed out with an explanation when unavailable. After sending a snippet, you can type straight into the terminal.
- Snippets menu: folders can be expanded and collapsed (state remembered).

## 0.7.20

- Plusieurs sessions vers la même machine : « Ouvrir une nouvelle session » au clic droit (arbre ou onglet) ouvre une deuxième console, que l'on peut afficher côte à côte.
- Vue partagée par glisser-déposer : glisser une connexion ou un onglet sur l'espace de travail pour l'afficher à gauche ou à droite.
- Snippets : rangement en dossiers et sous-dossiers, par glisser-déposer. Les boutons Snippets et Fichiers sont maintenant dans la barre d'onglets, à côté de la capture.
- Fenêtre de mise à jour : les notes de version s'affichent dans la langue choisie.
- Several sessions to the same machine: "Open a new session" on right-click (tree or tab) opens a second console, which can be shown side by side.
- Split view by drag and drop: drag a connection or a tab onto the workspace to show it on the left or right.
- Snippets: organise them in folders and subfolders, by drag and drop. The Snippets and Files buttons are now in the tab bar, next to the screenshot button.
- Update window: release notes are shown in the chosen language.

## 0.7.19

- Le menu clic droit du navigateur (Actualiser, Enregistrer sous, Imprimer…) et ses raccourcis (F5, Ctrl+R…) ne s'affichent plus dans LoggedIn : plus de rechargement accidentel qui coupe les sessions. Les touches restent transmises au terminal et au bureau à distance.
- Le bouton ⓘ de la barre d'onglets replie et déplie la fiche de droite.
- The browser's right-click menu (Refresh, Save as, Print…) and its shortcuts (F5, Ctrl+R…) no longer appear in LoggedIn: no more accidental reload cutting sessions. The keys still reach the terminal and remote desktop.
- The ⓘ button in the tab bar folds and unfolds the right-hand panel.

## 0.7.18

- Arbre des connexions et fiche de droite : une poignée les replie en une colonne d'icônes (nom au survol, double-clic pour ouvrir, clic droit pour le menu). L'état est mémorisé.
- Connection tree and right-hand panel: a handle folds them into a column of icons (name on hover, double-click to open, right-click for the menu). The state is remembered.

## 0.7.17

- Onglets : quand la fenêtre est étroite, la barre d'onglets défile avec des flèches ou la molette, l'onglet actif reste visible et les boutons d'action restent accessibles.
- README : captures d'écran mises à jour.
- Tabs: in a narrow window, the tab bar scrolls with arrows or the mouse wheel, the active tab stays visible and the action buttons remain accessible.
- README: updated screenshots.

## 0.7.16

- Bureau à distance : Ctrl, Maj et Alt + clic, Ctrl + molette, pavé numérique, Verr. Num et Verr. Maj, touches maintenues et touche Pause fonctionnent dans la session.
- Remote desktop: Ctrl, Shift and Alt + click, Ctrl + wheel, numeric keypad, Num Lock and Caps Lock, held keys and the Pause key now work in the session.

## 0.7.15

- Sécurité : mise à jour des bibliothèques du bureau à distance et de SSH, qui corrige les derniers avis de sécurité connus sur les dépendances.
- Security: updated the remote desktop and SSH libraries, fixing the last known security advisories in dependencies.

## 0.7.14

- Arbre des connexions et fiche de droite : leur largeur se règle en glissant leur bord, et elle est mémorisée. Les noms longs s'affichent en entier au survol.
- Bureau à distance : la résolution suit la taille de l'onglet aussi à l'ouverture d'une fenêtre agrandie ou en passant en plein écran pendant la connexion (plus de bureau en 4:3 avec des bandes noires).
- Connection tree and right-hand panel: drag their edge to set their width, which is remembered. Long names show in full on hover.
- RDP: the resolution follows the tab size also when opening in a maximized window or switching to full screen while connecting (no more 4:3 desktop with black bars).

## 0.7.13

- Fenêtres de création et de modification (connexion, dossier, identifiants, paramètres…) : un clic à côté ne les ferme plus, même au retour depuis une autre application. On les ferme avec la croix, Annuler ou Échap.
- Mises à jour : LoggedIn les recherche aussi pendant qu'il est ouvert (toutes les heures par défaut, réglable). En cours de session, la fenêtre attend une pause pour ne rien interrompre.
- Creation and edit windows (connection, folder, credentials, settings…): clicking outside no longer closes them, even when coming back from another app. Close them with the cross, Cancel or Esc.
- Updates: LoggedIn also checks for them while open (hourly by default, adjustable). During a session, the window waits for a pause so nothing is interrupted.

## 0.7.12

- Fenêtres de dialogue : elles restent ouvertes quand on revient dans l'application ou qu'on clique à côté après avoir commencé à les remplir.
- Import des fichiers RDCMan (.rdg), avec leurs groupes.
- Visite guidée au premier lancement, relançable depuis les paramètres.
- Version portable : un zip à décompresser, sans installation (clé USB…), qui garde ses données dans le dossier LoggedIn-data à côté de l'exe.
- Bureau à distance : la souris et le clavier réagissent plus vite.
- Capture d'écran d'une session SSH, RDP ou VNC en un clic, enregistrée en PNG et copiée dans le presse-papiers.
- Bureau à distance : le pointeur de la souris prend la forme envoyée par le serveur (curseur texte, flèches de redimensionnement…).
- Dialogs: they stay open when coming back to the app or clicking outside after starting to fill them in.
- Import of RDCMan files (.rdg), with their groups.
- Guided tour on first launch, can be restarted from the settings.
- Portable version: a zip to unpack, no install needed (USB stick…), that keeps its data in the LoggedIn-data folder next to the exe.
- RDP: mouse and keyboard respond faster.
- One-click screenshot of an SSH, RDP or VNC session, saved as PNG and copied to the clipboard.
- RDP: the mouse pointer takes the shape sent by the server (text cursor, resize arrows…).

## 0.7.11

- Bureau à distance : affichage et saisie plus fluides, surtout pendant une sélection ou un glisser à la souris. Fond d'écran désactivé par défaut, comme dans mRemoteNG (option « Afficher le fond d'écran » dans Paramètres > Bureau à distance).
- Coffre : les mots de passe maîtres trop courants (« password », « 12345678 », « azerty123 »…) sont refusés à la création et au changement. La jauge de force les signale. Un coffre existant s'ouvre toujours.
- RDP: smoother display and input, especially while selecting or dragging with the mouse. Wallpaper off by default, as in mRemoteNG ("Show the wallpaper" option in Settings > Remote desktop).
- Vault: master passwords that are too common ("password", "12345678", "qwerty123"…) are refused when creating or changing it. The strength meter flags them. An existing vault still opens.

## 0.7.10

- Sécurité : mise à jour des composants du bureau à distance (correction d'un plantage qu'un serveur pouvait provoquer) et de Tauri.
- Security: updated the remote desktop components (fixes a crash a server could trigger) and Tauri.

## 0.7.9

- Fenêtres de dialogue : elles tiennent dans une petite fenêtre, le contenu défile et les boutons restent visibles.
- Arbre : plusieurs connexions sélectionnées se déplacent ensemble vers un dossier (glisser-déposer ou clic droit « Déplacer vers… »).
- Dialogs: they fit in a small window, the content scrolls and the buttons stay visible.
- Tree: several selected connections move together to a folder (drag and drop or right-click "Move to…").

## 0.7.8

- Bureau à distance : les raccourcis avec la touche Windows (Win+R, Win+E…) vont à la machine distante et non plus au PC.
- RDP: Windows key shortcuts (Win+R, Win+E…) go to the remote machine instead of the PC.

## 0.7.7

- Bureau à distance : sous Windows, le clavier d'une session passe par une fenêtre native, comme dans mRemoteNG. La touche Windows seule va à la machine distante ; tentative de correction pour ses raccourcis (Win+R…).
- RDP: on Windows, a session's keyboard goes through a native window, as in mRemoteNG. The Windows key alone goes to the remote machine; tried to fix its shortcuts (Win+R…).

## 0.7.6

- Bureau à distance : tentative de correction de la touche Windows, qui ouvrait aussi le menu Démarrer du PC.
- RDP: tried to fix the Windows key also opening the PC's Start menu.

## 0.7.5

- Presse-papiers RDP : les fichiers copiés sur la machine distante peuvent de nouveau être collés sur le PC.
- Bureau à distance : journal de diagnostic plus précis pour la touche Windows.
- RDP clipboard: files copied on the remote machine can be pasted on the PC again.
- RDP: more precise diagnostic log for the Windows key.

## 0.7.4

- Bureau à distance : tentative de correction pour que la touche Windows aille uniquement à la machine distante.
- RDP: tried to make the Windows key go only to the remote machine.

## 0.7.3

- Bureau à distance : mises à jour de sécurité du moteur RDP.
- Presse-papiers RDP : images copiées depuis le serveur mieux restituées, collage vers le PC plus fiable.
- RDP: security updates of the RDP engine.
- RDP clipboard: images copied from the server render correctly, pasting to the PC is more reliable.

## 0.7.2

- Snippets : 11 commandes Linux courantes fournies (espace disque, mémoire, services, ports…), ajoutées une seule fois.
- README plus concis.
- Mises à jour de sécurité des dépendances.
- Snippets: 11 common Linux commands included (disk space, memory, services, ports…), added once.
- Shorter README.
- Dependency security updates.

## 0.7.1

- Arbre : menu du clic droit (se connecter, modifier, favori, supprimer) sur les connexions et les dossiers.
- Sélection multiple (Ctrl+clic, Maj+clic) pour supprimer ou ouvrir plusieurs connexions d'un coup.
- Dossiers réordonnables par glisser-déposer.
- Journal du presse-papiers RDP plus détaillé pour le diagnostic.
- Tree: right-click menu (connect, edit, favorite, delete) on connections and folders.
- Multiple selection (Ctrl+click, Shift+click) to delete or open several connections at once.
- Folders can be reordered by drag-and-drop.
- More detailed RDP clipboard log for troubleshooting.

## 0.7.0

- Sous-dossiers sur plusieurs niveaux, comme mRemoteNG (création, glisser-déposer, import mRemoteNG, export JSON/CSV).
- Subfolders on several levels, as in mRemoteNG (creation, drag-and-drop, mRemoteNG import, JSON/CSV export).

## 0.6.9

- RDP : couper-coller de fichiers du serveur vers le PC sans erreur.
- RDP : le bouton Ctrl+Alt+Suppr ne disparaît plus après « Client Windows ».
- RDP: cutting and pasting files from the server to the PC no longer fails.
- RDP: the Ctrl+Alt+Del button no longer disappears after "Windows client".

## 0.6.8

- Fenêtre « Mise à jour disponible » au démarrage, avec les nouveautés et le choix de mettre à jour maintenant ou plus tard.
- "Update available" window at startup, with what's new and the choice to update now or later.

## 0.6.7

- RDP : boutons Ctrl+Alt+Suppr et « Client Windows » déplacés dans le panneau d'informations.
- L'interface ne passe plus sous la barre des tâches après un changement d'écran ou un plein écran.
- Renforcement de la sécurité (export, publication des versions, presse-papiers, imports).
- Correctif d'enregistrement des connexions, tests automatiques supplémentaires.
- Mises à jour de sécurité des dépendances.
- RDP: Ctrl+Alt+Del and "Windows client" buttons moved to the info panel.
- The UI no longer slips under the taskbar after a screen change or full screen.
- Security hardening (export, release publishing, clipboard, imports).
- Connection saving fix, more automated tests.
- Dependency security updates.

## 0.6.6

- RDP : tentative de correction de l'envoi de la touche Windows à la session.
- RDP: tried to fix sending the Windows key to the session.

## 0.6.5

- RDP : la résolution suit la taille de l'onglet, sans reconnexion.
- RDP : tentative d'envoi de la touche Windows à la session distante.
- RDP: the resolution follows the tab size, without reconnecting.
- RDP: tried to send the Windows key to the remote session.

## 0.6.4

- Arbre des connexions masquable (Ctrl+B ou icône Connexions).
- RDP : copier-coller corrigé dans les deux sens.
- Message clair si une version est déjà publiée.
- Connection tree can be hidden (Ctrl+B or Connections icon).
- RDP: copy-paste fixed in both directions.
- Clear message when a version is already published.

## 0.6.3

- Journal de diagnostic local (sans mot de passe ni contenu copié).
- Captures d'écran du README mises à jour.
- Local diagnostic log (no passwords, no copied content).
- README screenshots updated.

## 0.6.2

- RDP : copier-coller de fichiers et d'images dans l'onglet (Windows).
- Bouton « play » à côté de chaque connexion pour se connecter en un clic.
- RDP : Kerberos pour les comptes de domaine, son du serveur, lecteurs et imprimante partagés sur demande, bandeau d'erreur fermable.
- Licence MIT, politique de confidentialité et de signature du code.
- RDP: copy-paste of files and images in the tab (Windows).
- "Play" button next to each connection to connect in one click.
- RDP: Kerberos for domain accounts, server sound, drives and printer shared on request, closable error banner.
- MIT license, privacy and code signing policies.

## 0.6.1

- RDP : Kerberos, TLS de Windows pour les anciens serveurs, bascule possible sur le client Windows (mstsc).
- RDP: Kerberos, Windows TLS for older servers, optional switch to the Windows client (mstsc).

## 0.6.0

- Rebond SSH par un bastion, agent SSH (Pageant, OpenSSH) et génération de clés Ed25519.
- Saisie simultanée dans plusieurs terminaux.
- Découverte de machines (scan réseau, Active Directory) et Wake-on-LAN.
- Onglets glissables et détachables dans une nouvelle fenêtre.
- Consoles web (iLO, iDRAC…) dans l'onglet, Telnet et port série.
- Presse-papiers texte dans les sessions RDP.
- Un simple clic affiche la fiche d'une connexion, le double-clic ouvre l'onglet.
- SSH jump host, SSH agent (Pageant, OpenSSH) and Ed25519 key generation.
- Simultaneous input to several terminals.
- Machine discovery (network scan, Active Directory) and Wake-on-LAN.
- Draggable tabs that can be detached into a new window.
- Web consoles (iLO, iDRAC…) in the tab, Telnet and serial port.
- Text clipboard in RDP sessions.
- A single click shows a connection's details, a double-click opens the tab.

## 0.5.0

- Première version publiée : coffre chiffré (AES-256-GCM, Argon2id), terminal SSH avec SFTP et tunnels, RDP dans l'onglet, VNC, import mRemoteNG, paramètres et mises à jour automatiques.
- First published version: encrypted vault (AES-256-GCM, Argon2id), SSH terminal with SFTP and tunnels, RDP in the tab, VNC, mRemoteNG import, settings and automatic updates.
