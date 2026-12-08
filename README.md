# LoggedIn

Gestionnaire de connexions à distance (RDP, SSH, VNC) moderne, ergonomique et sécurisé, pensé comme une alternative à mRemoteNG.

![Aperçu de LoggedIn](docs/apercu.png)

## Stack

- **Tauri 2** (cœur en Rust) : application légère, accès système contrôlé.
- **React 19 + TypeScript + Vite** pour l'interface.

## Tests

```bash
cd src-tauri && cargo test                 # tests unitaires
# Tests contre de vrais serveurs (SSH sur 127.0.0.1:2222, VNC sur 127.0.0.1:5905) :
cargo test -- --ignored live
```

## Démarrer

Prérequis : Node.js 20+, Rust stable, et les [prérequis Tauri](https://v2.tauri.app/start/prerequisites/) de votre système (WebView2 sous Windows).

```bash
npm install
npm run tauri dev     # lance l'application de bureau
npm run dev           # interface seule dans le navigateur (données de démo)
npm run tauri build   # produit l'installeur
```

## Feuille de route

- [x] Base de l'application : arbre de connexions, onglets, connexion rapide (Ctrl+K)
- [x] Coffre chiffré (mot de passe maître, Argon2id + AES-256-GCM, fichier `vault.lgv` dans le dossier de données de l'appli)
- [x] Création / édition / suppression des connexions et dossiers
- [x] Import / export JSON et CSV (import CSV mRemoteNG reconnu)
- [x] Terminal SSH intégré (xterm.js + russh) : mot de passe, clé privée, keyboard-interactive, empreinte serveur mémorisée et vérifiée
- [x] RDP via le client Windows (mstsc), identifiants passés par le gestionnaire d'identifiants Windows puis effacés (FreeRDP sous Linux)
- [x] VNC intégré (noVNC) via un pont local qui gère lui-même le mot de passe VNC
- [x] Paramètres complets : général, apparence (thème clair/sombre, accent, taille), terminal et SSH, RDP (résolution, redirections, son, /admin), VNC, sécurité (verrouillage auto ou à la réduction, changement du mot de passe maître)
- [x] Import du confCons.xml de mRemoteNG (dossiers et mots de passe déchiffrés)
- [ ] RDP affiché directement dans l'onglet
