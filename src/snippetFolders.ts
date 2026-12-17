import type { Snippet, SnippetFolder } from "./types";
import { tr } from "./i18n";

/** Un groupe affiché : « Sans dossier » (id null) puis chaque dossier, dans l'ordre du coffre. */
export interface SnippetSection {
  id: string | null;
  name: string;
  items: Snippet[];
}

/** Range les commandes par dossier ; un dossier inconnu compte comme « sans dossier ». */
export function groupSnippets(folders: SnippetFolder[], snippets: Snippet[]): SnippetSection[] {
  const known = new Set(folders.map((f) => f.id));
  const of = (s: Snippet) => (s.folderId && known.has(s.folderId) ? s.folderId : null);
  return [
    { id: null, name: tr("Sans dossier"), items: snippets.filter((s) => of(s) === null) },
    ...folders.map((f) => ({ id: f.id, name: f.name, items: snippets.filter((s) => of(s) === f.id) })),
  ];
}

/** Dossier qui suit `targetId` (sans compter `skipId`, le dossier déplacé) ; absent : à la fin. */
export function moveTargetAfter(folders: SnippetFolder[], targetId: string, skipId: string): string | undefined {
  const rest = folders.filter((f) => f.id !== skipId);
  const i = rest.findIndex((f) => f.id === targetId);
  return i >= 0 ? rest[i + 1]?.id : undefined;
}
