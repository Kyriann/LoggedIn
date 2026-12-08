# LoggedIn

Gestionnaire de connexions à distance (RDP, SSH, VNC) moderne, ergonomique et sécurisé, pensé comme une alternative à mRemoteNG.

![Aperçu de LoggedIn](docs/apercu-v0.1.png)

## Stack

- **Tauri 2** (cœur en Rust) : application légère, accès système contrôlé.
- **React 19 + TypeScript + Vite** pour l'interface.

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
- [ ] Terminal SSH intégré (xterm.js + russh)
- [ ] RDP : lancement via mstsc, puis affichage intégré dans l'onglet
- [ ] VNC intégré
