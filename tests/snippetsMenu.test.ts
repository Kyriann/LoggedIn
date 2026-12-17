import { beforeEach, describe, expect, it } from "vitest";
import { groupSnippets, loadMenuCollapsed, menuGroups, saveMenuCollapsed } from "../src/snippetFolders";
import type { Snippet, SnippetFolder } from "../src/types";

const folders: SnippetFolder[] = [
  { id: "a", name: "Linux" },
  { id: "b", name: "Réseau", parentId: "a" },
  { id: "c", name: "Windows" },
];
const snip = (id: string, folderId: string | null): Snippet => ({ id, name: id, command: "echo " + id, folderId });
const snippets = [snip("1", null), snip("2", "a"), snip("3", "b"), snip("4", "b"), snip("5", "c")];
const sections = groupSnippets(folders, snippets).filter((s) => s.items.length > 0);

describe("menu Snippets : groupes repliables", () => {
  beforeEach(() => localStorage.clear());

  it("tout est déplié par défaut", () => {
    const g = menuGroups(folders, sections, new Set());
    expect(g.map((x) => [x.section.id, x.collapsed, x.count])).toEqual([
      [null, false, 1],
      ["a", false, 1],
      ["b", false, 2],
      ["c", false, 1],
    ]);
  });

  it("un dossier replié masque ses sous-dossiers et compte leurs commandes", () => {
    const g = menuGroups(folders, sections, new Set(["a"]));
    expect(g.map((x) => [x.section.id, x.collapsed, x.count])).toEqual([
      [null, false, 1],
      ["a", true, 3],
      ["c", false, 1],
    ]);
  });

  it("replie « Sans dossier » et un sous-dossier seul", () => {
    const g = menuGroups(folders, sections, new Set(["", "b"]));
    expect(g.map((x) => [x.section.id, x.collapsed])).toEqual([
      [null, true],
      ["a", false],
      ["b", true],
      ["c", false],
    ]);
  });

  it("un parent sans commande directe ne masque pas ses sous-dossiers", () => {
    const only = sections.filter((s) => s.id !== "a");
    const g = menuGroups(folders, only, new Set(["a"]));
    expect(g.map((x) => x.section.id)).toEqual([null, "b", "c"]);
  });

  it("mémorise l'état et ignore un stockage abîmé", () => {
    saveMenuCollapsed(new Set(["a", ""]));
    expect([...loadMenuCollapsed()].sort()).toEqual(["", "a"]);
    localStorage.setItem("loggedin.snippetsMenuCollapsed", "{pas du json");
    expect(loadMenuCollapsed().size).toBe(0);
    localStorage.setItem("loggedin.snippetsMenuCollapsed", JSON.stringify([1, "x", null]));
    expect([...loadMenuCollapsed()]).toEqual(["x"]);
  });
});
