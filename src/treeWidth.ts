// Largeur de l'arbre des connexions : bornée et mémorisée entre deux lancements
// (localStorage, donc dans LoggedIn-data pour la version portable).

export const TREE_WIDTH_KEY = "loggedin.treeWidth";
export const TREE_WIDTH_DEFAULT = 270;
export const TREE_WIDTH_MIN = 200;
const TREE_WIDTH_MAX = 640;

/** Largeur maximale : 640 px, sans dépasser la moitié de la fenêtre. */
export function treeWidthMax(viewport = typeof window === "undefined" ? 1920 : window.innerWidth): number {
  return Math.max(TREE_WIDTH_MIN, Math.min(TREE_WIDTH_MAX, Math.floor(viewport / 2)));
}

export function clampTreeWidth(w: number, viewport?: number): number {
  if (!Number.isFinite(w)) return TREE_WIDTH_DEFAULT;
  return Math.round(Math.min(treeWidthMax(viewport), Math.max(TREE_WIDTH_MIN, w)));
}

export function loadTreeWidth(): number {
  try {
    const raw = localStorage.getItem(TREE_WIDTH_KEY);
    return raw === null ? TREE_WIDTH_DEFAULT : clampTreeWidth(Number(raw));
  } catch {
    return TREE_WIDTH_DEFAULT;
  }
}

export function storeTreeWidth(w: number): void {
  try {
    localStorage.setItem(TREE_WIDTH_KEY, String(w));
  } catch {
    /* stockage indisponible : la largeur ne sera pas mémorisée */
  }
}
