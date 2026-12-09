import { describe, expect, it } from "vitest";
import { childFolders, folderOptions, folderPath, isWithin, totalConnections } from "../src/folders";
import type { Folder } from "../src/types";

const conn = (id: string) => ({ id, name: id, protocol: "ssh" as const, host: "h", port: 22, hasPassword: false, hasPrivateKey: false });
const folders: Folder[] = [
  { id: "a", name: "Clients", connections: [conn("1")] },
  { id: "b", name: "Acme", parentId: "a", connections: [conn("2"), conn("3")] },
  { id: "c", name: "Prod", parentId: "b", connections: [] },
  { id: "d", name: "Interne", connections: [] },
];

describe("sous-dossiers", () => {
  it("construit l'arbre et les chemins", () => {
    expect(childFolders(folders, null).map((f) => f.id)).toEqual(["a", "d"]);
    expect(childFolders(folders, "a").map((f) => f.id)).toEqual(["b"]);
    expect(folderPath(folders, "c")).toBe("Clients / Acme / Prod");
    expect(folderOptions(folders).map((o) => o.label)).toEqual(["Clients", "Clients / Acme", "Clients / Acme / Prod", "Interne"]);
    expect(totalConnections(folders, "a")).toBe(3);
  });

  it("repère les sous-dossiers et résiste aux boucles", () => {
    expect(isWithin(folders, "c", "a")).toBe(true);
    expect(isWithin(folders, "a", "c")).toBe(false);
    const loop: Folder[] = [
      { id: "x", name: "X", parentId: "y", connections: [] },
      { id: "y", name: "Y", parentId: "x", connections: [] },
    ];
    expect(isWithin(loop, "x", "z")).toBe(false);
    expect(folderOptions(loop)).toHaveLength(2);
  });
});
