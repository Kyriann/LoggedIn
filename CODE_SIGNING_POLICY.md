# Politique de signature du code / Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## Français

- **Ce qui est signé** : uniquement l'installeur Windows de LoggedIn (`LoggedIn_<version>_x64-setup.exe`), compilé à partir de ce dépôt public par le workflow GitHub Actions « Publier une version », sur les machines hébergées par GitHub. Aucun binaire tiers ou compilé ailleurs n'est soumis à la signature.
- **Rôles** :
  - Auteurs et relecteurs (committers, reviewers) : [Kyriann](https://github.com/Kyriann)
  - Approbateurs (approvers) : [Kyriann](https://github.com/Kyriann)
- **Approbation** : chaque demande de signature est approuvée à la main dans SignPath par un approbateur.
- **Sécurité des comptes** : la double authentification est obligatoire sur les comptes GitHub et SignPath des personnes ci-dessus.
- **Confidentialité** : voir la [politique de confidentialité](PRIVACY.md). LoggedIn n'envoie aucune donnée à un tiers, à part la vérification des mises à jour sur github.com, désactivable.

## English

- **What is signed**: only the LoggedIn Windows installer (`LoggedIn_<version>_x64-setup.exe`), built from this public repository by the "Publier une version" GitHub Actions workflow, on GitHub-hosted runners. No third-party binary, or binary built elsewhere, is submitted for signing.
- **Roles**:
  - Committers and reviewers: [Kyriann](https://github.com/Kyriann)
  - Approvers: [Kyriann](https://github.com/Kyriann)
- **Approval**: every signing request is approved manually in SignPath by an approver.
- **Account security**: multi-factor authentication is required on the GitHub and SignPath accounts of the people above.
- **Privacy**: see the [privacy policy](PRIVACY.md). LoggedIn sends no data to third parties, apart from the update check on github.com, which can be turned off.
