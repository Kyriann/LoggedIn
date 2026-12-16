import { describe, expect, it } from "vitest";
import { isBrowserShortcut } from "../src/nativeMenu";

const k = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) => ({
  key,
  code: "",
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe("raccourcis du navigateur", () => {
  it("bloque actualiser, imprimer, enregistrer et la navigation", () => {
    for (const e of [
      k("F5"),
      k("r", { ctrlKey: true }),
      k("R", { ctrlKey: true, shiftKey: true }),
      k("p", { ctrlKey: true }),
      k("s", { ctrlKey: true }),
      k("ArrowLeft", { altKey: true }),
      k("ArrowRight", { altKey: true }),
      k("BrowserBack"),
      k("F7"),
      k("I", { ctrlKey: true, shiftKey: true }),
    ])
      expect(isBrowserShortcut(e), JSON.stringify(e)).toBe(true);
  });

  it("laisse passer les raccourcis utiles", () => {
    for (const e of [
      k("c", { ctrlKey: true }),
      k("v", { ctrlKey: true }),
      k("x", { ctrlKey: true }),
      k("a", { ctrlKey: true }),
      k("z", { ctrlKey: true }),
      k("k", { ctrlKey: true }),
      k("l", { ctrlKey: true }),
      k("b", { ctrlKey: true }),
      k("w", { ctrlKey: true }),
      k("Tab", { ctrlKey: true }),
      k("ArrowLeft"),
      k("ArrowLeft", { ctrlKey: true }),
      k("F2"),
      k("Escape"),
    ])
      expect(isBrowserShortcut(e), JSON.stringify(e)).toBe(false);
  });
});
