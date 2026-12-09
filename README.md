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

### Fonctionnalités

**Connexions**
- **SSH** avec terminal intégré (xterm.js) : mot de passe, clé privée, keyboard-interactive. Empreinte du serveur mémorisée puis vérifiée.
- **SFTP** : explorateur de fichiers à côté du terminal (envoi par glisser-déposer, téléchargement, renommage, suppression).
- **Tunnels SSH** : redirections de ports locales ouvertes avec la session.
- **Rebond SSH (bastion)** : joindre un serveur interne en passant par une autre connexion SSH, comme `ProxyJump`. Le bastion s'authentifie avec ses propres identifiants, son empreinte est vérifiée et mémorisée comme pour toute connexion, et rien n'est ouvert en local.
- **Agent SSH** : les clés de l'agent OpenSSH de Windows ou de Pageant sont essayées automatiquement (désactivable). Les clés restent dans l'agent, et l'agent n'est jamais transmis au serveur.
- **Génération de clés** : une clé Ed25519 se crée depuis la fiche de connexion. La clé privée va dans le coffre chiffré, la clé publique se copie en un clic pour `authorized_keys`.
- **Saisie simultanée** : un bouton de la barre d'onglets envoie ce que vous tapez (et les snippets) à tous les terminaux SSH ouverts. Les terminaux concernés sont encadrés en orange, et chacun peut être exclu d'un clic. Elle repart désactivée à chaque lancement.
- **Découverte de machines** : scan d'une plage d'adresses (ports SSH, RDP, VNC, HTTPS, Telnet, 1024 adresses au plus, simple ouverture de connexion TCP) ou lecture des ordinateurs actifs d'Active Directory avec la session Windows, sans mot de passe. Les machines déjà présentes sont signalées, les autres s'ajoutent en un clic dans le dossier choisi.
- **Wake-on-LAN** : renseignez l'adresse MAC d'une machine (reprise aussi depuis mRemoteNG) et réveillez-la d'un clic depuis le panneau d'informations.
- **Onglets glissables et détachables** : réorganisez les onglets à la souris, fermez-les d'un clic molette, et glissez-en un hors de la fenêtre (ou cliquez sur le bouton fenêtre) pour l'ouvrir dans sa propre fenêtre. Verrouiller le coffre verrouille aussi les fenêtres détachées.
- **Consoles web** (iLO, iDRAC, IPMI, routeurs, NAS…) : nouveau type de connexion WEB, ouvert dans l'onglet. Boutons pour copier l'utilisateur et le mot de passe : le mot de passe ne passe jamais par l'interface, n'apparaît ni dans l'historique du presse-papiers Windows (Win+V) ni dans sa synchronisation cloud, et s'efface après 30 secondes. La page distante n'a accès à aucune fonction de LoggedIn.
- **Telnet et port série** : pour les vieux switchs, onduleurs et consoles d'équipements, dans le même terminal que SSH (snippets et saisie simultanée compris). Port série en 8N1, vitesse au choix, ports détectés automatiquement. Telnet n'étant pas chiffré, LoggedIn le rappelle à chaque ouverture.
- **Snippets** : commandes enregistrées, à coller ou exécuter en un clic.
- **RDP affiché dans l'onglet** (IronRDP) : TLS + NLA, ouverture de session automatique, clavier AZERTY, Ctrl+Alt+Suppr, **copier-coller de texte, d'images et de fichiers** dans les deux sens (désactivable), **son du serveur joué sur le PC** (activé par défaut), **lecteurs et imprimante du PC** partagés sur demande (désactivés par défaut). Les boutons Ctrl+Alt+Suppr et « Client Windows » sont dans le panneau d'informations. La **touche Windows** va à la machine distante (pas au PC) quand la session a le focus. La **résolution suit la taille de l'onglet** (fenêtre déplacée ou redimensionnée, arbre ou panneau masqué), sans reconnexion. Ou, au choix, le client Windows (mstsc).
  - Comptes de domaine en **Kerberos** (contrôleur trouvé automatiquement), NTLM sinon. TLS de Windows (Schannel) : compatible avec les vieux serveurs comme 2012 R2.
  - Les comptes protégés (groupe Protected Users, NTLM interdit) se connectent en Kerberos. Un identifiant saisi avec deux préfixes (`DOMAINE\domaine.local\compte`) est corrigé tout seul.
  - Si le client intégré n'arrive pas à se connecter, un bandeau donne la cause exacte, avec les boutons **Reconnecter** et **Client Windows** (mstsc, mêmes identifiants). Le bandeau se ferme avec sa croix.
- **VNC** intégré (noVNC).
- **Vue partagée** : deux sessions côte à côte.

**Organisation**
- Arbre de dossiers et **sous-dossiers** sur autant de niveaux que voulu (comme mRemoteNG), avec **glisser-déposer** des connexions et des dossiers (pour les ranger ou les réordonner), **menu du clic droit** (se connecter, modifier, supprimer), **sélection multiple** (Ctrl+clic, Maj+clic) pour supprimer ou ouvrir plusieurs connexions d'un coup, **favoris**, **récents**, recherche, **connexion rapide** (Ctrl+K). L'arbre et le panneau d'informations se masquent pour laisser toute la place à la session (Ctrl+B, bouton ⓘ).
- **Ouvrir tout un dossier** d'un clic.
- **Disponibilité des serveurs** : pastille verte ou rouge mise à jour chaque minute.
- **Identifiants partagés** : un compte (ex. administrateur du domaine) lié à plusieurs connexions.
- **Journal des connexions** : ouvertures, fermetures, échecs.
- **Import / export** JSON, CSV et **confCons.xml de mRemoteNG** (dossiers, sous-dossiers et mots de passe compris).

**Sécurité**
- **Coffre chiffré** AES-256-GCM, clé dérivée du mot de passe maître par Argon2id. Résistant aux ordinateurs quantiques.
- **Windows Hello** (visage, empreinte, PIN) pour déverrouiller.
- Verrouillage automatique, générateur de mots de passe, mots de passe jamais envoyés à l'interface.
- Détails et audit : [SECURITY.md](SECURITY.md).

**Confort**
- Thème sombre ou clair, couleur d'accent, interface en **français ou anglais**.
- **Mises à jour automatiques** signées : au démarrage, une fenêtre propose d'installer la nouvelle version (ou plus tard).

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

### Installation
1. Téléchargez `LoggedIn_x.y.z_x64-setup.exe` depuis les [Releases](https://github.com/Kyriann/LoggedIn/releases/latest). Ce projet utilise la [SignPath Foundation](https://signpath.org/) pour la signature du code (candidature en cours, voir la [politique de signature](CODE_SIGNING_POLICY.md)).
2. Lancez-le. L'exe n'est pas encore signé : si Windows SmartScreen s'affiche, cliquez sur **Informations complémentaires** puis **Exécuter quand même**.
3. Au premier lancement, créez votre **mot de passe maître**. Il ne peut pas être récupéré : notez-le en lieu sûr.

Les mises à jour suivantes s'installent depuis l'application (fenêtre au démarrage, barre du bas ou Paramètres > Général).

### Prise en main
- **Ajouter une connexion** : bouton **+** en haut de l'arbre. Choisissez SSH, RDP, VNC, WEB, Telnet ou Série, l'hôte, les identifiants.
- **Consulter ou modifier** : un simple clic sélectionne la connexion et affiche sa fiche à droite, sans ouvrir d'onglet.
- **Se connecter** : petit bouton « play » à côté du nom (au survol), double-clic sur la connexion, bouton « Se connecter » de la fiche, ou **Ctrl+K** puis tapez son nom.
- **Importer depuis mRemoteNG** : icône Coffre dans la barre de gauche > Importer, choisissez `confCons.xml`.
- **Windows Hello** : Paramètres > Sécurité.
- **Langue** : Paramètres > Général.

Raccourcis : `Ctrl+K` connexion rapide · `Ctrl+B` masquer / afficher l'arbre des connexions (ou l'icône Connexions du rail) · `Ctrl+W` fermer l'onglet · `Ctrl+Tab` onglet suivant · `Ctrl+L` verrouiller. Dans un terminal, ajoutez `Maj`.

### Où sont mes données ?
Tout est dans `%APPDATA%\fr.loggedin.app\` : `vault.lgv` (coffre chiffré) et, si activé, `hello.json` (clé du coffre protégée par Windows Hello). Sauvegardez `vault.lgv` : sans le mot de passe maître, il est illisible.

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

Structure : `src/` interface React, `src-tauri/src/` cœur Rust (`vault.rs` coffre, `ssh.rs`, `sftp.rs`, `tunnel.rs`, `rdp_embedded.rs`, `vnc.rs`, `hello.rs`, `discover.rs` scan and AD, `term.rs` Telnet and serial, `web.rs` web consoles, `wol.rs` Wake-on-LAN, `discover.rs` scan et AD, `term.rs` Telnet et série, `web.rs` consoles web, `wol.rs` Wake-on-LAN, `commands.rs` commandes appelées par l'interface).

Publier une version : augmentez la version dans `package.json`, `src-tauri/tauri.conf.json` et `src-tauri/Cargo.toml`, puis lancez **Actions > Publier une version**.

---

## English

### Why LoggedIn?
mRemoteNG is handy but aging: dated UI, weakly protected passwords. LoggedIn keeps the idea (a connection tree, tabs) with a modern interface and a truly encrypted vault.

### Features

**Connections**
- **SSH** with a built-in terminal (xterm.js): password, private key, keyboard-interactive. Server fingerprint pinned and checked.
- **SFTP**: file browser next to the terminal (drag-and-drop upload, download, rename, delete).
- **SSH tunnels**: local port forwarding opened with the session.
- **SSH jump host (bastion)**: reach an internal server through another SSH connection, like `ProxyJump`. The jump host uses its own credentials, its fingerprint is checked and remembered like any connection, and nothing is opened locally.
- **SSH agent**: keys from the Windows OpenSSH agent or Pageant are tried automatically (can be turned off). Keys stay in the agent, and the agent is never forwarded to the server.
- **Key generation**: create an Ed25519 key from the connection form. The private key goes into the encrypted vault, and the public key is copied in one click for `authorized_keys`.
- **Simultaneous input**: a tab bar button sends what you type (and snippets) to every open SSH terminal. Terminals that receive it get an orange frame, and each one can be excluded in one click. It is always off at startup.
- **Machine discovery**: scan an address range (SSH, RDP, VNC, HTTPS, Telnet ports, 1024 addresses at most, plain TCP connection attempt) or read enabled computers from Active Directory with your Windows session, no password needed. Machines already in the vault are flagged, the others are added in one click to the chosen folder.
- **Wake-on-LAN**: enter a machine's MAC address (also imported from mRemoteNG) and wake it up in one click from the info panel.
- **Draggable, detachable tabs**: reorder tabs with the mouse, close them with a middle click, and drag one out of the window (or click the window button) to open it in its own window. Locking the vault also locks detached windows.
- **Web consoles** (iLO, iDRAC, IPMI, routers, NAS…): new WEB connection type, opened in the tab. Buttons copy the username and password: the password never goes through the UI, stays out of Windows clipboard history (Win+V) and cloud sync, and is cleared after 30 seconds. The remote page has no access to any LoggedIn feature.
- **Telnet and serial port**: for old switches, UPSes and device consoles, in the same terminal as SSH (snippets and simultaneous input included). Serial port in 8N1, selectable speed, ports detected automatically. Since Telnet is not encrypted, LoggedIn reminds you each time it opens.
- **Snippets**: saved commands, pasted or run in one click.
- **RDP inside the tab** (IronRDP): TLS + NLA, automatic logon, physical keyboard layout, Ctrl+Alt+Del, two-way **copy-paste of text, images and files** (can be turned off), **server sound played on the PC** (on by default), **PC drives and printer** shared on request (off by default). The Ctrl+Alt+Del and "Windows client" buttons are in the info panel. The **Windows key** goes to the remote machine (not the PC) when the session has focus. The **resolution follows the tab size** (window moved or resized, tree or panel hidden), without reconnecting. Or the Windows client (mstsc) if you prefer.
  - Domain accounts use **Kerberos** (domain controller found automatically), NTLM otherwise. Windows TLS (Schannel): works with older servers such as 2012 R2.
  - Protected accounts (Protected Users group, NTLM forbidden) connect with Kerberos. A username typed with two prefixes (`DOMAIN\domain.local\account`) is fixed automatically.
  - If the built-in client cannot connect, a banner gives the exact cause, with **Reconnect** and **Windows client** (mstsc, same credentials) buttons. Close the banner with its cross.
- Built-in **VNC** (noVNC).
- **Split view**: two sessions side by side.

**Organization**
- Tree of folders and **subfolders**, as deep as you like (as in mRemoteNG), with **drag-and-drop** of connections and folders (to file or reorder them), a **right-click menu** (connect, edit, delete), **multiple selection** (Ctrl+click, Shift+click) to delete or open several connections at once, **favorites**, **recent**, search, **quick connect** (Ctrl+K). The tree and the info panel can be hidden to give the session the whole window (Ctrl+B, ⓘ button).
- **Open a whole folder** in one click.
- **Server availability**: green or red dot refreshed every minute.
- **Shared credentials**: one account (e.g. domain admin) linked to many connections.
- **Connection log**: opened, closed and failed sessions.
- **Import / export** JSON, CSV and **mRemoteNG confCons.xml** (folders, subfolders and passwords included).

**Security**
- **Encrypted vault**: AES-256-GCM, key derived from the master password with Argon2id. Quantum-resistant.
- **Windows Hello** (face, fingerprint, PIN) to unlock.
- Auto-lock, password generator, passwords never sent to the UI.
- Details and audit: [SECURITY.md](SECURITY.md).

**Comfort**
- Dark or light theme, accent color, UI in **English or French**.
- Signed **automatic updates**: at startup, a window offers to install the new version (or later).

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

### Install
1. Download `LoggedIn_x.y.z_x64-setup.exe` from the [Releases](https://github.com/Kyriann/LoggedIn/releases/latest). This project uses the [SignPath Foundation](https://signpath.org/) for code signing (application pending, see the [code signing policy](CODE_SIGNING_POLICY.md)).
2. Run it. The .exe is not code-signed yet: if Windows SmartScreen shows up, click **More info** then **Run anyway**.
3. On first launch, create your **master password**. It cannot be recovered: keep it somewhere safe.

Later updates install from inside the app (startup window, bottom bar or Settings > General).

### Getting started
- **Add a connection**: **+** button above the tree. Pick SSH, RDP, VNC, WEB, Telnet or Serial, the host and credentials.
- **View or edit**: a single click selects the connection and shows its details on the right, without opening a tab.
- **Connect**: small "play" button next to the name (on hover), double-click the connection, use the Connect button in its details, or **Ctrl+K** and type its name.
- **Import from mRemoteNG**: Vault icon in the left bar > Import, pick `confCons.xml`.
- **Windows Hello**: Settings > Security.
- **Language**: Settings > General.

Shortcuts: `Ctrl+K` quick connect · `Ctrl+B` hide / show the connection tree (or the Connections icon in the rail) · `Ctrl+W` close tab · `Ctrl+Tab` next tab · `Ctrl+L` lock. In a terminal, add `Shift`.

### Where is my data?
Everything lives in `%APPDATA%\fr.loggedin.app\`: `vault.lgv` (encrypted vault) and, if enabled, `hello.json` (vault key protected by Windows Hello). Back up `vault.lgv`: without the master password it is unreadable.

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

Layout: `src/` React UI, `src-tauri/src/` Rust core (`vault.rs` vault, `ssh.rs`, `sftp.rs`, `tunnel.rs`, `rdp_embedded.rs`, `vnc.rs`, `hello.rs`, `commands.rs` commands called by the UI).

Release: bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then run **Actions > Publier une version**.

---

## Licence / License

LoggedIn est distribué sous licence [MIT](LICENSE). / LoggedIn is released under the [MIT](LICENSE) license.

- [Politique de confidentialité / Privacy policy](PRIVACY.md) : pas de compte, pas de télémétrie, coffre chiffré qui reste sur votre PC. / No account, no telemetry, encrypted vault that stays on your PC.
- [Politique de signature du code / Code signing policy](CODE_SIGNING_POLICY.md) : free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/) (candidature en cours / application pending).

<p align="center"><sub>Construit avec / Built with Tauri, Rust, React, russh, IronRDP, xterm.js, noVNC.</sub></p>
