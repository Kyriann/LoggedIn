import { describe, expect, it } from "vitest";
import { groupSnippets } from "../src/snippetFolders";

const folders = [
  { id: "sys", name: "Système" },
  { id: "rep", name: "Réplication", parentId: "sql" },
  { id: "sql", name: "MySQL" },
  { id: "web", name: "Apache" },
];

describe("dossiers de snippets", () => {
  it("range les commandes par dossier, dans l'ordre de l'arbre, « sans dossier » en premier", () => {
    const s = (id: string, folderId?: string | null) => ({ id, name: id, command: "ls", folderId });
    const g = groupSnippets(folders, [s("a"), s("b", "sql"), s("c", "perdu"), s("d", "rep"), s("e", "sql")]);
    expect(g.map((x) => x.id)).toEqual([null, "sys", "sql", "rep", "web"]);
    expect(g[0].items.map((x) => x.id)).toEqual(["a", "c"]);
    expect(g[2].items.map((x) => x.id)).toEqual(["b", "e"]);
    expect(g[3]).toMatchObject({ name: "Réplication", path: "MySQL / Réplication" });
    expect(g[4].items).toEqual([]);
  });
});
