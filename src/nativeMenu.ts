// Coupe le menu clic droit et les raccourcis du navigateur intégré (WebView2) :
// Retour, Actualiser, Enregistrer sous, Imprimer, Partager… n'ont pas de sens dans
// LoggedIn et peuvent recharger l'interface (sessions coupées, coffre reverrouillé).
// Les menus propres à LoggedIn (arbre, onglets, terminal, SFTP) gèrent eux-mêmes
// leur clic droit et ne sont pas touchés.

/** Champ de saisie : on y garde le petit menu Couper / Copier / Coller. */
export function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  // Le terminal cache une zone de texte : il a son propre clic droit (coller).
  if (el.closest(".xterm")) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName !== "INPUT") return false;
  const type = (el as HTMLInputElement).type;
  return ["text", "search", "url", "email", "tel", "number", "password", ""].includes(type);
}

/** Raccourci du navigateur à neutraliser (rechargement, impression, navigation…). */
export function isBrowserShortcut(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  const k = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  // Touches dédiées des claviers multimédias.
  if (["browserback", "browserforward", "browserrefresh", "browserhome", "browsersearch"].includes(k)) return true;
  // F5 (actualiser), F3 (rechercher), F7 (navigation au curseur), F12 (outils).
  if (!e.altKey && ["f3", "f5", "f7", "f12"].includes(k)) return true;
  // Alt+Flèche gauche/droite, Alt+Début : précédent, suivant, accueil.
  if (e.altKey && !ctrl && ["arrowleft", "arrowright", "home"].includes(k)) return true;
  if (ctrl && !e.altKey) {
    // Actualiser, imprimer, enregistrer, code source, rechercher, téléchargements, historique.
    if (["r", "p", "s", "u", "f", "g", "j", "h"].includes(k)) return true;
    // Outils de développement.
    if (e.shiftKey && ["i", "j", "c"].includes(k)) return true;
  }
  return false;
}

let installed = false;

export function blockBrowserChrome(win: Window = window): void {
  if (installed) return;
  installed = true;
  // Phase de bouillonnement : le terminal, le RDP et le VNC reçoivent d'abord la
  // touche ou le clic (ils les gèrent et les envoient à la machine distante),
  // puis on empêche seulement l'action par défaut du navigateur.
  win.addEventListener("contextmenu", (e) => {
    if (!isEditable(e.target)) e.preventDefault();
  });
  win.addEventListener("keydown", (e) => {
    if (isBrowserShortcut(e)) e.preventDefault();
  });
  // Boutons Précédent/Suivant de la souris.
  const sideButton = (e: MouseEvent) => {
    if (e.button === 3 || e.button === 4) e.preventDefault();
  };
  win.addEventListener("mouseup", sideButton);
  win.addEventListener("auxclick", sideButton);
}
