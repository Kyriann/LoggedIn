// Largeur des panneaux latéraux (arbre des connexions à gauche, fiche à droite) :
// bornée et mémorisée entre deux lancements (localStorage, donc dans
// LoggedIn-data pour la version portable).

export interface PanelSpec {
  key: string;
  def: number;
  min: number;
  max: number;
  /** Part maximale de la largeur de la fenêtre. */
  ratio: number;
}

export const TREE_PANEL: PanelSpec = { key: "loggedin.treeWidth", def: 270, min: 200, max: 640, ratio: 0.5 };
export const INFO_PANEL: PanelSpec = { key: "loggedin.infoWidth", def: 260, min: 220, max: 560, ratio: 0.35 };

const viewportWidth = () => (typeof window === "undefined" ? 1920 : window.innerWidth);

/** Largeur maximale : le maximum du panneau, sans dépasser sa part de la fenêtre. */
export function panelMax(p: PanelSpec, viewport = viewportWidth()): number {
  return Math.max(p.min, Math.min(p.max, Math.floor(viewport * p.ratio)));
}

export function clampPanel(p: PanelSpec, w: number, viewport?: number): number {
  if (!Number.isFinite(w)) return p.def;
  return Math.round(Math.min(panelMax(p, viewport), Math.max(p.min, w)));
}

export function loadPanelWidth(p: PanelSpec): number {
  try {
    const raw = localStorage.getItem(p.key);
    return raw === null ? p.def : clampPanel(p, Number(raw));
  } catch {
    return p.def;
  }
}

export function storePanelWidth(p: PanelSpec, w: number): void {
  try {
    localStorage.setItem(p.key, String(w));
  } catch {
    /* stockage indisponible : la largeur ne sera pas mémorisée */
  }
}
