import { describe, expect, it } from "vitest";
import { groupSnippets, moveTargetAfter } from "../src/snippetFolders";

const folders = [
  { id: "sys", name: "Système" },
  { id: "sql", name: "MySQL" },
  { id: "web", name: "Apache" },
];

describe("dossiers de snippets", () => {
  it("range les commandes par dossier, « sans dossier » en premier", () => {
    const s = (id: string, folderId?: string | null) => ({ id, name: id, command: "ls", folderId });
    const g = groupSnippets(folders, [s("a"), s("b", "sql"), s("c", "perdu"), s("d", "sys"), s("e", "sql")]);
    expect(g.map((x) => x.id)).toEqual([null, "sys", "sql", "web"]);
    expect(g[0].items.map((x) => x.id)).toEqual(["a", "c"]);
    expect(g[2].items.map((x) => x.id)).toEqual(["b", "e"]);
    expect(g[3].items).toEqual([]);
  });

  it("trouve la place après un dossier en ignorant celui qu'on déplace", () => {
    expect(moveTargetAfter(folders, "sys", "web")).toBe("sql");
    expect(moveTargetAfter(folders, "sys", "sql")).toBe("web");
    expect(moveTargetAfter(folders, "web", "sys")).toBeUndefined();
  });
});
