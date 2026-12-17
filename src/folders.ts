import type { Folder } from "./types";

/** Ce qui suffit pour ranger en arbre : dossiers de connexions et dossiers de snippets. */
export interface FolderLike {
  id: string;
  name: string;
  parentId?: string | null;
}

/** Sous-dossiers directs de `parentId` (racine si absent), dans l'ordre du coffre. */
export function childFolders<F extends FolderLike>(folders: F[], parentId?: string | null): F[] {
  const ids = new Set(folders.map((f) => f.id));
  return folders.filter((f) => (f.parentId && ids.has(f.parentId) ? f.parentId : null) === (parentId ?? null));
}

/** Chemin « Parent / Enfant » d'un dossier. */
export function folderPath(folders: FolderLike[], id: string): string {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const names: string[] = [];
  let cur = byId.get(id);
  while (cur && names.length <= folders.length) {
    names.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return names.join(" / ");
}

/** Vrai si `id` est `ancestor` ou l'un de ses sous-dossiers. */
export function isWithin(folders: FolderLike[], id: string, ancestor: string): boolean {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let cur: string | null | undefined = id;
  for (let i = 0; cur && i <= folders.length; i++) {
    if (cur === ancestor) return true;
    cur = byId.get(cur)?.parentId;
  }
  return false;
}

/** Dossiers dans l'ordre de l'arbre (parents avant enfants), avec leur chemin, pour les listes déroulantes. */
export function folderOptions(folders: FolderLike[]): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null) => {
    for (const f of childFolders(folders, parent)) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push({ id: f.id, label: folderPath(folders, f.id) });
      walk(f.id);
    }
  };
  walk(null);
  // Dossiers pris dans une boucle (coffre abîmé) : listés quand même.
  for (const f of folders) if (!seen.has(f.id)) out.push({ id: f.id, label: f.name });
  return out;
}

/** Nombre de connexions d'un dossier, sous-dossiers compris. */
export function totalConnections(folders: Folder[], id: string): number {
  return folders.filter((f) => isWithin(folders, f.id, id)).reduce((n, f) => n + f.connections.length, 0);
}
