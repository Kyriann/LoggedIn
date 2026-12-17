import type { Snippet, SnippetFolder } from "./types";
import { tr } from "./i18n";
import { folderOptions, isWithin } from "./folders";

/** Un groupe de commandes : « Sans dossier » (id null) puis chaque dossier, dans l'ordre de l'arbre. */
export interface SnippetSection {
  id: string | null;
  /** Nom du dossier. */
  name: string;
  /** Chemin « Parent / Enfant ». */
  path: string;
  items: Snippet[];
}

/** Range les commandes par dossier ; un dossier inconnu compte comme « sans dossier ». */
export function groupSnippets(folders: SnippetFolder[], snippets: Snippet[]): SnippetSection[] {
  const known = new Set(folders.map((f) => f.id));
  const of = (s: Snippet) => (s.folderId && known.has(s.folderId) ? s.folderId : null);
  const names = new Map(folders.map((f) => [f.id, f.name]));
  return [
    { id: null, name: tr("Sans dossier"), path: tr("Sans dossier"), items: snippets.filter((s) => of(s) === null) },
    ...folderOptions(folders).map((o) => ({ id: o.id, name: names.get(o.id) ?? o.label, path: o.label, items: snippets.filter((s) => of(s) === o.id) })),
  ];
}

/** Une ligne de titre du menu Snippets : un groupe, replié ou non, avec son nombre de commandes. */
export interface MenuGroup<S extends SnippetSection = SnippetSection> {
  section: S;
  collapsed: boolean;
  /** Commandes du groupe, plus celles de ses sous-dossiers masqués avec lui quand il est replié. */
  count: number;
}

/**
 * Groupes à afficher dans le menu Snippets : un groupe replié masque ses commandes et ses sous-dossiers.
 * `sections` est déjà filtré (groupes non vides, dans l'ordre de l'arbre).
 */
export function menuGroups<S extends SnippetSection>(folders: SnippetFolder[], sections: S[], collapsed: Set<string>): MenuGroup<S>[] {
  const out: MenuGroup<S>[] = [];
  const hiddenUnder: string[] = [];
  for (const sec of sections) {
    const parent = sec.id !== null ? hiddenUnder.find((a) => isWithin(folders, sec.id as string, a)) : undefined;
    if (parent !== undefined) {
      const g = out.find((x) => x.section.id === parent);
      if (g) g.count += sec.items.length;
      continue;
    }
    const isCollapsed = collapsed.has(sec.id ?? "");
    if (isCollapsed && sec.id !== null) hiddenUnder.push(sec.id);
    out.push({ section: sec, collapsed: isCollapsed, count: sec.items.length });
  }
  return out;
}

const MENU_COLLAPSED_KEY = "loggedin.snippetsMenuCollapsed";

/** Groupes repliés du menu Snippets, gardés d'une ouverture à l'autre (identifiants seulement). */
export function loadMenuCollapsed(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(MENU_COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 1000) : []);
  } catch {
    return new Set();
  }
}

export function saveMenuCollapsed(ids: Set<string>) {
  try {
    localStorage.setItem(MENU_COLLAPSED_KEY, JSON.stringify([...ids]));
  } catch {
    /* stockage indisponible : l'état reste en mémoire */
  }
}
