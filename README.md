<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="96" alt="LoggedIn" />
</p>

<h1 align="center">LoggedIn</h1>

<p align="center">
  <b>Gestionnaire de connexions à distance RDP, SSH, VNC, web, Telnet et série, moderne et sécurisé.</b><br/>
  <b>A modern and secure RDP, SSH, VNC, web, Telnet and serial remote connection manager.</b><br/>
  <i>Alternative à / alternative to mRemoteNG · Windows · Tauri 2 + Rust + React</i>
</p>

<p align="center">
  <a href="https://github.com/Kyriann/LoggedIn/releases/latest"><img src="https://img.shields.io/github/v/release/Kyriann/LoggedIn?label=version" alt="Version" /></a>
  <a href="https://github.com/Kyriann/LoggedIn/releases"><img src="https://img.shields.io/github/downloads/Kyriann/LoggedIn/total?label=t%C3%A9l%C3%A9chargements%20%2F%20downloads" alt="Downloads" /></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?logo=windows" alt="Windows 10 | 11" />
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Kyriann/LoggedIn" alt="MIT" /></a>
</p>

<p align="center">
  <a href="#français">Français</a> · <a href="#english">English</a>
</p>

<p align="center">
  <img src="docs/screenshots/split-real.png" alt="LoggedIn : SSH et RDP côte à côte / SSH and RDP side by side" />
</p>

> ✨ **Entièrement vibecodé / Fully vibecoded** : ce logiciel a été entièrement écrit avec l'IA (Claude). This software was entirely written with AI (Claude).

---

## Français

### Pourquoi LoggedIn ?
mRemoteNG est pratique mais vieillissant : interface datée, mots de passe mal protégés. LoggedIn garde l'idée (un arbre de connexions, des onglets) avec une interface moderne et un coffre réellement chiffré.

Une alternative gratuite et open source à mRemoteNG, Royal TS, MobaXterm ou Remote Desktop Manager, pour les administrateurs systèmes et réseaux.

### Fonctionnalités

**Connexions**
- **SSH** avec terminal intégré, **SFTP** à côté du terminal, tunnels, rebond par un bastion, agent SSH (Pageant, OpenSSH) et génération de clés.
- **RDP dans l'onglet** : copier-coller de texte, d'images et de fichiers, son du serveur, curseurs de la machine distante (redimensionnement, texte…), résolution adaptée à la fenêtre, raccourcis clavier transmis à la machine distante (touche Windows, Ctrl+clic, Maj+clic, pavé numérique…), Kerberos pour les comptes de domaine. Le client Windows (mstsc) reste disponible.
- **VNC**, **consoles web** (iLO, iDRAC, routeurs, NAS…), **Telnet** et **port série**.
- **Snippets** rangés en dossiers et sous-dossiers repliables (ex. Système, MySQL, Apache), avec les mêmes gestes que l'arbre des connexions, et **saisie simultanée** dans plusieurs terminaux.
- **Onglets** glissables et détachables, **vue partagée** de deux sessions par glisser-déposer, y compris deux consoles SSH vers la même machine.
- **Capture d'écran** d'une session SSH, RDP ou VNC en un clic : enregistrée dans `Images\LoggedIn` et copiée dans le presse-papiers.
- **Découverte de machines** (scan réseau ou Active Directory) et **Wake-on-LAN**.

**Organisation**
- Arbre de **dossiers et sous-dossiers** comme mRemoteNG : glisser-déposer, clic droit, sélection multiple, favoris, récents, recherche et connexion rapide (Ctrl+K).
- **Ouvrir tout un dossier** d'un clic, **disponibilité** des serveurs en direct.
- **Identifiants partagés** entre plusieurs connexions, **journal des connexions**.
- **Import / export** JSON, CSV, **mRemoteNG** (dossiers et mots de passe compris) et **RDCMan** (fichiers `.rdg` : groupes, serveurs, utilisateurs, ports).

**Sécurité**
- **Coffre chiffré** AES-256-GCM (Argon2id), résistant aux ordinateurs quantiques.
- **Windows Hello** pour déverrouiller, verrouillage automatique, générateur de mots de passe.
- Détails : [SECURITY.md](SECURITY.md).

**Confort**
- **Visite guidée** au premier lancement, relançable depuis les paramètres.
- Thème sombre ou clair, interface en **français ou anglais**.
- **Mises à jour automatiques** signées, recherchées au démarrage puis à intervalle réglable pendant l'utilisation. Le bouton « À propos » (en haut à droite) indique la version installée, sa date de publication et la page de téléchargement.

### Captures d'écran

| | |
|---|---|
| ![Déverrouillage](docs/screenshots/fr-unlock.png) Déverrouillage (mot de passe ou Windows Hello) | ![Terminal SSH](docs/screenshots/fr-ssh.png) Terminal SSH et panneau d'informations |
| ![SFTP](docs/screenshots/fr-sftp.png) Fichiers SFTP à côté du terminal | ![RDP](docs/screenshots/rdp-real.png) Bureau à distance dans l'onglet |
| ![Journal](docs/screenshots/fr-log.png) Journal des connexions | ![Paramètres](docs/screenshots/fr-settings.png) Paramètres de sécurité |
| ![Nouvelle connexion](docs/screenshots/fr-connection.png) Fiche de connexion (tunnels, générateur) | ![Vue partagée](docs/screenshots/split-real.png) Vue partagée SSH + RDP |
| ![Bastion](docs/screenshots/fr-jump.png) Rebond SSH par un bastion | ![Clé SSH](docs/screenshots/fr-cle.png) Génération d'une clé SSH |
| ![Saisie simultanée](docs/screenshots/fr-broadcast.png) Saisie simultanée dans plusieurs terminaux | ![Découverte](docs/screenshots/fr-discover-ad.png) Découverte : Active Directory et scan réseau |
| ![Wake-on-LAN](docs/screenshots/fr-wol.png) Réveil d'une machine (Wake-on-LAN) | ![Fenêtre détachée](docs/screenshots/detached-window.png) Onglet détaché dans sa fenêtre |
| ![Console web](docs/screenshots/fr-web.png) Console web dans un onglet | ![Port série](docs/screenshots/fr-serial.png) Console sur port série |
| ![Visite guidée](docs/screenshots/fr-tour.png) Visite guidée du premier lancement | |

### Installation
1. Téléchargez `LoggedIn_x.y.z_x64-setup.exe` depuis les [Releases](https://github.com/Kyriann/LoggedIn/releases/latest). Ce projet utilise la [SignPath Foundation](https://signpath.org/) pour la signature du code (candidature en cours, voir la [politique de signature](CODE_SIGNING_POLICY.md)).
2. Lancez-le. L'exe n'est pas encore signé : si Windows SmartScreen s'affiche, cliquez sur **Informations complémentaires** puis **Exécuter quand même**.
3. Au premier lancement, créez votre **mot de passe maître** (8 caractères minimum, les mots de passe trop courants comme « 12345678 » sont refusés). Il ne peut pas être récupéré : notez-le en lieu sûr.

Les mises à jour suivantes s'installent depuis l'application (fenêtre au démarrage, barre du bas ou Paramètres > Général).

**Version portable** (sans installation, par exemple sur une clé USB) : téléchargez `LoggedIn_x.y.z_x64-portable.zip`, décompressez-le et lancez `LoggedIn.exe`. Vos connexions et réglages restent dans le dossier `LoggedIn-data` à côté de l'exe : LoggedIn ne range aucune donnée sur le PC (le client Bureau à distance de Windows, s'il est utilisé, garde son propre historique). Il faut que Microsoft Edge WebView2 soit présent (déjà là sur Windows 11). Pour mettre à jour, remplacez `LoggedIn.exe` par celui du nouveau zip en gardant `LoggedIn-data`. Windows Hello n'est pas proposé dans cette version.

### Prise en main
- **Ajouter une connexion** : bouton **+** en haut de l'arbre. Choisissez SSH, RDP, VNC, WEB, Telnet ou Série, l'hôte, les identifiants.
- **Consulter ou modifier** : un simple clic sélectionne la connexion et affiche sa fiche à droite, sans ouvrir d'onglet.
- **Se connecter** : petit bouton « play » à côté du nom (au survol), double-clic sur la connexion, bouton « Se connecter » de la fiche, ou **Ctrl+K** puis tapez son nom.
- **Importer depuis mRemoteNG ou RDCMan** : icône Coffre dans la barre de gauche > Importer, choisissez `confCons.xml` ou votre fichier `.rdg`. Les mots de passe RDCMan sont récupérés seulement sur le compte Windows qui les a enregistrés ; sinon, ressaisissez-les.
- **Windows Hello** : Paramètres > Sécurité.
- **Langue** : Paramètres > Général.
- **Revoir la visite guidée** : Paramètres > Général > Relancer la visite.
- **Largeur des panneaux** : glissez le bord de l'arbre des connexions (à gauche) ou de la fiche (à droite) pour l'élargir, utile pour les noms longs. Un double-clic sur ce bord revient à la largeur d'origine ; la largeur est mémorisée.
- **Replier les panneaux** : la petite poignée au milieu du bord de l'arbre ou de la fiche les replie en une colonne d'icônes (protocole de chaque connexion, actions de la fiche), avec le nom complet au survol. Un clic les redéplie ; l'état est mémorisé.

Raccourcis : `Ctrl+K` connexion rapide · `Ctrl+B` masquer / afficher l'arbre des connexions (ou l'icône Connexions du rail) · `Ctrl+W` fermer l'onglet · `Ctrl+Tab` onglet suivant · `Ctrl+L` verrouiller. Dans un terminal, ajoutez `Maj`.

### Où sont mes données ?
Tout est dans `%APPDATA%\fr.loggedin.app\` : `vault.lgv` (coffre chiffré) et, si activé, `hello.json` (clé du coffre protégée par Windows Hello). Sauvegardez `vault.lgv` : sans le mot de passe maître, il est illisible. Version portable : tout est dans `LoggedIn-data`, à côté de `LoggedIn.exe`. Les captures d'écran vont dans `Images\LoggedIn` (dans `LoggedIn-data\Captures` pour la version portable).

### Développement
Prérequis : Node.js 20+, Rust stable, et les [prérequis Tauri](https://v2.tauri.app/start/prerequisites/) (WebView2 sous Windows).

```bash
npm install
npm run tauri dev     # application de bureau
npm run dev           # interface seule dans le navigateur, avec données de démo
npm run tauri build   # installeur
npm test              # tests de l'interface (Vitest)
cd src-tauri && cargo test                 # tests unitaires
cargo test -- --ignored live               # tests contre de vrais serveurs SSH / VNC / RDP locaux
```

Structure : `src/` interface React, `src-tauri/src/` cœur Rust (`vault.rs` coffre, `ssh.rs`, `sftp.rs`, `tunnel.rs`, `rdp_embedded.rs`, `vnc.rs`, `hello.rs`, `discover.rs` scan et AD, `term.rs` Telnet et série, `web.rs` consoles web, `wol.rs` Wake-on-LAN, `commands.rs` commandes appelées par l'interface).

Publier une version : augmentez la version dans `package.json`, `src-tauri/tauri.conf.json` et `src-tauri/Cargo.toml`, puis lancez **Actions > Publier une version**.

---

## English

### Why LoggedIn?
mRemoteNG is handy but aging: dated UI, weakly protected passwords. LoggedIn keeps the idea (a connection tree, tabs) with a modern interface and a truly encrypted vault.

A free and open-source alternative to mRemoteNG, Royal TS, MobaXterm or Remote Desktop Manager, for system and network administrators.

### Features

**Connections**
- **SSH** with a built-in terminal, **SFTP** next to the terminal, tunnels, jump hosts, SSH agent (Pageant, OpenSSH) and key generation.
- **RDP inside the tab**: copy-paste of text, images and files, server sound, the remote machine's mouse cursors (resize, text…), resolution that fits the window, keyboard shortcuts passed to the remote machine (Windows key, Ctrl+click, Shift+click, numeric keypad…), Kerberos for domain accounts. The Windows client (mstsc) is still available.
- **VNC**, **web consoles** (iLO, iDRAC, routers, NAS…), **Telnet** and **serial port**.
- **Snippets** sorted into collapsible folders and subfolders (e.g. System, MySQL, Apache), with the same gestures as the connection tree, and **simultaneous input** to several terminals.
- Draggable, detachable **tabs**, **split view** of two sessions by drag and drop, including two SSH consoles to the same machine.
- One-click **screenshot** of an SSH, RDP or VNC session: saved to `Pictures\LoggedIn` and copied to the clipboard.
- **Machine discovery** (network scan or Active Directory) and **Wake-on-LAN**.

**Organization**
- Tree of **folders and subfolders** as in mRemoteNG: drag-and-drop, right-click menu, multiple selection, favorites, recent, search and quick connect (Ctrl+K).
- **Open a whole folder** in one click, live server **availability**.
- **Shared credentials** across connections, **connection log**.
- **Import / export** JSON, CSV, **mRemoteNG** (folders and passwords included) and **RDCMan** (`.rdg` files: groups, servers, users, ports).

**Security**
- **Encrypted vault**: AES-256-GCM (Argon2id), quantum-resistant.
- **Windows Hello** to unlock, auto-lock, password generator.
- Details: [SECURITY.md](SECURITY.md).

**Comfort**
- **Guided tour** on first launch, can be replayed from the settings.
- Dark or light theme, UI in **English or French**.
- Signed **automatic updates**, checked on startup and then at an adjustable interval while in use. The About button (top right) shows the installed version, its release date and the download page.

### Screenshots

| | |
|---|---|
| ![Unlock](docs/screenshots/en-unlock.png) Unlock (password or Windows Hello) | ![SSH terminal](docs/screenshots/en-ssh.png) SSH terminal and info panel |
| ![SFTP](docs/screenshots/en-sftp.png) SFTP files next to the terminal | ![RDP](docs/screenshots/rdp-real.png) Remote desktop in the tab (French UI) |
| ![Log](docs/screenshots/en-log.png) Connection log | ![Settings](docs/screenshots/en-settings.png) Security settings |
| ![New connection](docs/screenshots/en-connection.png) Connection form (tunnels, generator) | ![Split view](docs/screenshots/split-real.png) SSH + RDP split view (French UI) |
| ![Jump host](docs/screenshots/en-jump.png) SSH through a jump host | ![SSH key](docs/screenshots/en-cle.png) SSH key generation |
| ![Simultaneous input](docs/screenshots/en-broadcast.png) Simultaneous input to several terminals | ![Discovery](docs/screenshots/en-discover-scan.png) Discovery: network scan and Active Directory |
| ![Wake-on-LAN](docs/screenshots/en-wol.png) Waking a machine up (Wake-on-LAN) | ![Detached window](docs/screenshots/detached-window.png) Tab detached into its own window |
| ![Web console](docs/screenshots/en-web.png) Web console in a tab | ![Serial port](docs/screenshots/en-serial.png) Serial port console |
| ![Guided tour](docs/screenshots/en-tour.png) First-launch guided tour | |

### Install
1. Download `LoggedIn_x.y.z_x64-setup.exe` from the [Releases](https://github.com/Kyriann/LoggedIn/releases/latest). This project uses the [SignPath Foundation](https://signpath.org/) for code signing (application pending, see the [code signing policy](CODE_SIGNING_POLICY.md)).
2. Run it. The .exe is not code-signed yet: if Windows SmartScreen shows up, click **More info** then **Run anyway**.
3. On first launch, create your **master password** (at least 8 characters; very common passwords such as "12345678" are refused). It cannot be recovered: keep it somewhere safe.

Later updates install from inside the app (startup window, bottom bar or Settings > General).

**Portable version** (no install, e.g. on a USB stick): download `LoggedIn_x.y.z_x64-portable.zip`, unzip it and run `LoggedIn.exe`. Your connections and settings stay in the `LoggedIn-data` folder next to the exe: LoggedIn stores no data on the PC (the Windows Remote Desktop client, if used, keeps its own history). Microsoft Edge WebView2 must be present (it already is on Windows 11). To update, replace `LoggedIn.exe` with the one from the new zip and keep `LoggedIn-data`. Windows Hello is not offered in this version.

### Getting started
- **Add a connection**: **+** button above the tree. Pick SSH, RDP, VNC, WEB, Telnet or Serial, the host and credentials.
- **View or edit**: a single click selects the connection and shows its details on the right, without opening a tab.
- **Connect**: small "play" button next to the name (on hover), double-click the connection, use the Connect button in its details, or **Ctrl+K** and type its name.
- **Import from mRemoteNG or RDCMan**: Vault icon in the left bar > Import, pick `confCons.xml` or your `.rdg` file. RDCMan passwords are recovered only on the Windows account that saved them; otherwise, enter them again.
- **Windows Hello**: Settings > Security.
- **Language**: Settings > General.
- **Replay the guided tour**: Settings > General > Replay the tour.
- **Panel width**: drag the edge of the connection tree (left) or of the details panel (right) to widen it, handy for long names. Double-click that edge to go back to the original width; the width is remembered.
- **Fold the panels**: the small handle in the middle of the tree's or the details panel's edge folds them into a column of icons (each connection's protocol, the panel's actions), with the full name on hover. Click again to unfold; the state is remembered.

Shortcuts: `Ctrl+K` quick connect · `Ctrl+B` hide / show the connection tree (or the Connections icon in the rail) · `Ctrl+W` close tab · `Ctrl+Tab` next tab · `Ctrl+L` lock. In a terminal, add `Shift`.

### Where is my data?
Everything lives in `%APPDATA%\fr.loggedin.app\`: `vault.lgv` (encrypted vault) and, if enabled, `hello.json` (vault key protected by Windows Hello). Back up `vault.lgv`: without the master password it is unreadable. Portable version: everything is in `LoggedIn-data`, next to `LoggedIn.exe`. Screenshots go to `Pictures\LoggedIn` (`LoggedIn-data\Captures` for the portable version).

### Development
Requirements: Node.js 20+, stable Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) (WebView2 on Windows).

```bash
npm install
npm run tauri dev     # desktop app
npm run dev           # UI only in the browser, with demo data
npm run tauri build   # installer
npm test              # UI tests (Vitest)
cd src-tauri && cargo test                 # unit tests
cargo test -- --ignored live               # tests against real local SSH / VNC / RDP servers
```

Layout: `src/` React UI, `src-tauri/src/` Rust core (`vault.rs` vault, `ssh.rs`, `sftp.rs`, `tunnel.rs`, `rdp_embedded.rs`, `vnc.rs`, `hello.rs`, `discover.rs` scan and AD, `term.rs` Telnet and serial, `web.rs` web consoles, `wol.rs` Wake-on-LAN, `commands.rs` commands called by the UI).

Release: bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then run **Actions > Publier une version**.

---

## Contribuer / Contributing

Bugs et idées : ouvrez une [issue](https://github.com/Kyriann/LoggedIn/issues/new/choose). Voir [CONTRIBUTING.md](CONTRIBUTING.md). / Bugs and ideas: open an [issue](https://github.com/Kyriann/LoggedIn/issues/new/choose). See [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Licence / License

LoggedIn est distribué sous licence [MIT](LICENSE). / LoggedIn is released under the [MIT](LICENSE) license.

- [Politique de confidentialité / Privacy policy](PRIVACY.md) : pas de compte, pas de télémétrie, coffre chiffré qui reste sur votre PC. / No account, no telemetry, encrypted vault that stays on your PC.
- [Politique de signature du code / Code signing policy](CODE_SIGNING_POLICY.md) : free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/) (candidature en cours / application pending).

<p align="center"><sub>Construit avec / Built with Tauri, Rust, React, russh, IronRDP, xterm.js, noVNC.</sub></p>
