import type { Snippet, SnippetFolder } from "./types";
import { tr } from "./i18n";
import { folderOptions } from "./folders";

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
