import { beforeEach, describe, expect, it, vi } from "vitest";

const writes: [string, string][] = [];
vi.mock("../src/api", () => ({ api: { sshWrite: (id: string, d: string) => void writes.push([id, d]) } }));
const { broadcast } = await import("../src/broadcast");

describe("saisie simultanée", () => {
  beforeEach(() => {
    writes.length = 0;
    broadcast.setEnabled(false);
    for (const id of ["a", "b", "c"]) broadcast.unregister(id);
    for (const id of ["a", "b", "c"]) broadcast.register(id);
  });

  it("désactivée : la saisie ne part que vers sa propre session", () => {
    broadcast.send("a", "ls\r");
    expect(writes).toEqual([["a", "ls\r"]]);
  });

  it("activée : la saisie part vers toutes les sessions sauf les exclues", () => {
    broadcast.setEnabled(true);
    broadcast.toggleExcluded("c");
    broadcast.send("a", "x");
    expect(writes.map((w) => w[0]).sort()).toEqual(["a", "b"]);
  });

  it("une session exclue tape seulement chez elle", () => {
    broadcast.setEnabled(true);
    broadcast.toggleExcluded("b");
    broadcast.send("b", "y");
    expect(writes).toEqual([["b", "y"]]);
  });

  it("désactiver remet les exclusions à zéro", () => {
    broadcast.setEnabled(true);
    broadcast.toggleExcluded("b");
    broadcast.setEnabled(false);
    expect(broadcast.isExcluded("b")).toBe(false);
  });
});
