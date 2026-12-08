# LoggedIn

Gestionnaire de connexions à distance (RDP, SSH, VNC) moderne, ergonomique et sécurisé, pensé comme une alternative à mRemoteNG.

![Aperçu de LoggedIn v0.1](docs/apercu-v0.1.png)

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
- [ ] Coffre chiffré des identifiants (mot de passe maître, AES-256-GCM / Argon2)
- [ ] Création / édition / import des connexions (dont import mRemoteNG)
- [ ] Terminal SSH intégré (xterm.js + russh)
- [ ] RDP : lancement via mstsc, puis affichage intégré dans l'onglet
- [ ] VNC intégré
