# Sécurité / Security

🇫🇷 [Français](#français) · 🇬🇧 [English](#english)

---

## Français

### Signaler une faille
Merci de ne pas ouvrir d'issue publique : utilisez **Security > Report a vulnerability** sur GitHub (signalement privé).

### Modèle de sécurité
| Élément | Protection |
|---|---|
| Coffre (`vault.lgv`) | AES-256-GCM, clé dérivée du mot de passe maître par Argon2id (64 Mio, 3 itérations). Rien n'est stocké en clair, le mot de passe maître n'est jamais écrit. Résistant aux ordinateurs quantiques (chiffrement symétrique 256 bits). |
| Windows Hello | Une clé RSA du TPM signe un défi aléatoire ; la signature chiffre la clé du coffre (`hello.json`). Inutilisable sans vérification Windows Hello sur ce PC. |
| Mots de passe en mémoire | Restent dans le cœur Rust (jamais envoyés à l'interface), effacés de la mémoire (`zeroize`) au verrouillage. |
| SSH | Empreinte du serveur mémorisée à la première connexion, connexion refusée si elle change. |
| RDP intégré | TLS + NLA, empreinte du certificat mémorisée puis vérifiée. |
| RDP via mstsc | Le mot de passe passe par le gestionnaire d'identifiants Windows (effacé après 20 s), jamais dans le fichier .rdp ni sur la ligne de commande. |
| VNC | Pont local sur 127.0.0.1 avec jeton à usage unique ; l'authentification VNC est faite par le cœur Rust. ⚠️ Le protocole VNC n'est pas chiffré : passez par un tunnel SSH hors réseau de confiance. |
| Tunnels SSH | Ports ouverts uniquement sur 127.0.0.1. |
| Journal des connexions | Stocké dans le coffre chiffré. |
| Interface | CSP stricte (aucun script externe ni inline), aucun rendu HTML de données. |
| Mises à jour | Signées (minisign) et vérifiées avant installation. |

### Audit du 9 décembre 2026
Relecture des ajouts v0.6.x, de l'import/export, du coffre, des protocoles et du workflow de publication. `cargo audit` et `npm audit` : rien de nouveau.

**Corrigé** : une fuite de données sensibles dans l'export, un durcissement de la chaîne de publication des mises à jour, la protection des mots de passe copiés, la validation des fichiers d'import et quelques points de défense en profondeur. Mettez à jour vers la prochaine version.

**Risques connus (acceptés)**
- Presse-papiers RDP partagé : comme avec mstsc, le serveur peut lire ce que vous copiez sur le PC pendant la session. Désactivez le partage du presse-papiers pour un serveur peu fiable.
- Partage des lecteurs (désactivé par défaut) : quand il est activé, tous les lecteurs du PC sont visibles par le serveur.

### Audit du 8 décembre 2026
Relecture du code Rust et de l'interface, `cargo audit`, `npm audit`, recherche de secrets dans tout l'historique git.

**Corrigé**
- **Injection dans le fichier .rdp** (importance haute) : un hôte ou un utilisateur contenant un saut de ligne (fichier d'import piégé) pouvait ajouter des lignes au fichier .rdp (partage des disques, programme au démarrage). Les caractères de contrôle sont maintenant refusés, avec un test.
- **Argon2id renforcé** : 19 Mio / 2 itérations → 64 Mio / 3 itérations pour les nouveaux coffres et à chaque changement de mot de passe.
- **Workflows GitHub** : le nom de branche passe par une variable d'environnement (pas d'injection de script), droits du jeton réduits à la lecture pour la compilation.

**Vérifié sans problème**
- Aucun secret, clé ou adresse e-mail personnelle dans l'historique git (les mots de passe présents sont ceux de serveurs de test locaux).
- `npm audit` : 0 vulnérabilité. Aucun `innerHTML` / `eval` dans l'interface.
- Les mots de passe ne transitent jamais vers l'interface ; les exports en clair sont optionnels et signalés par un avertissement.

**Risques connus (acceptés)**
- `rsa 0.10.0-rc.18` (RUSTSEC-2023-0071, attaque Marvin par mesure de temps) : utilisé par IronRDP pour NLA, sans version corrigée disponible ; exploitation à distance très difficile dans ce contexte.
- `russh 0.64.1` (RUSTSEC-2026-0495) : concerne le serveur d'agent SSH, que LoggedIn n'utilise pas.
- `heapless 0.7` (avis « unsound ») : dépendance indirecte d'IronRDP (cartes à puce), chemins de code non utilisés.
- Première connexion SSH/RDP en confiance (TOFU), comme OpenSSH.
- L'exe n'est pas signé (SmartScreen affiche un avertissement).

**Recommandations**
- Épingler les actions GitHub tierces sur un SHA de commit.
- Mettre à jour IronRDP et russh dès que leurs versions compatibles sortent.

---

## English

### Reporting a vulnerability
Please do not open a public issue: use **Security > Report a vulnerability** on GitHub (private report).

### Security model
| Item | Protection |
|---|---|
| Vault (`vault.lgv`) | AES-256-GCM, key derived from the master password with Argon2id (64 MiB, 3 iterations). Nothing is stored in clear text, the master password is never written. Quantum-resistant (256-bit symmetric encryption). |
| Windows Hello | A TPM-backed RSA key signs a random challenge; the signature encrypts the vault key (`hello.json`). Useless without Windows Hello verification on that PC. |
| Passwords in memory | Stay in the Rust core (never sent to the UI), wiped (`zeroize`) when the vault is locked. |
| SSH | Server fingerprint pinned on first connection, connection refused if it changes. |
| Embedded RDP | TLS + NLA, certificate fingerprint pinned then verified. |
| RDP via mstsc | Password goes through the Windows Credential Manager (removed after 20 s), never in the .rdp file nor on the command line. |
| VNC | Local bridge on 127.0.0.1 with a one-time token; VNC authentication is done by the Rust core. ⚠️ VNC is not encrypted: use an SSH tunnel outside trusted networks. |
| SSH tunnels | Ports bound to 127.0.0.1 only. |
| Connection log | Stored inside the encrypted vault. |
| UI | Strict CSP (no external or inline scripts), no HTML rendering of data. |
| Updates | Signed (minisign) and verified before install. |

### Audit of December 9, 2026
Review of the v0.6.x additions, import/export, vault, protocols and the release workflow. `cargo audit` and `npm audit`: nothing new.

**Fixed**: a sensitive data leak in export, hardening of the update release pipeline, protection of copied passwords, import file validation and a few defense-in-depth items. Update to the next release.

**Known, accepted risks**
- Shared RDP clipboard: as with mstsc, the server can read what you copy on the PC during the session. Turn clipboard sharing off for an untrusted server.
- Drive sharing (off by default): when on, all the PC's drives are visible to the server.

### Audit of December 8, 2026
Review of the Rust core and UI, `cargo audit`, `npm audit`, secret scan of the whole git history.

**Fixed**
- **.rdp file injection** (high): a host or user name containing a line break (malicious import file) could add lines to the .rdp file (drive sharing, startup program). Control characters are now rejected, with a test.
- **Stronger Argon2id**: 19 MiB / 2 iterations → 64 MiB / 3 iterations for new vaults and on every password change.
- **GitHub workflows**: branch name passed through an environment variable (no script injection), read-only token for builds.

**Checked, no issue**
- No secret, key or personal e-mail in the git history (passwords found belong to local test servers).
- `npm audit`: 0 vulnerabilities. No `innerHTML` / `eval` in the UI.
- Passwords never reach the UI; clear-text exports are opt-in with a warning.

**Known, accepted risks**
- `rsa 0.10.0-rc.18` (RUSTSEC-2023-0071, Marvin timing attack): used by IronRDP for NLA, no fixed version available; very hard to exploit remotely here.
- `russh 0.64.1` (RUSTSEC-2026-0495): affects the SSH agent server, not used by LoggedIn.
- `heapless 0.7` (unsound advisories): indirect IronRDP dependency (smart cards), unused code paths.
- Trust on first use for SSH/RDP, like OpenSSH.
- The .exe is not code-signed (SmartScreen shows a warning).

**Recommendations**
- Pin third-party GitHub Actions to a commit SHA.
- Upgrade IronRDP and russh as soon as compatible releases ship.
