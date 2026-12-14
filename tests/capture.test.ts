import { describe, expect, it } from "vitest";
import { captureName, paletteColor } from "../src/capture";

describe("capture d'écran", () => {
  it("nomme le fichier avec la connexion et l'heure locale", () => {
    expect(captureName("Serveur web", new Date(2026, 11, 14, 8, 5, 3))).toBe("Serveur web 2026-12-14 08-05-03");
  });

  it("retire les caractères interdits dans un nom de fichier", () => {
    expect(captureName("../a\\b:c*?", new Date(2026, 0, 2, 3, 4, 5))).toBe("_a_b_c__ 2026-01-02 03-04-05");
    expect(captureName("  ", new Date(2026, 0, 2, 3, 4, 5))).toBe("capture 2026-01-02 03-04-05");
  });

  it("calcule la palette 256 couleurs du terminal", () => {
    const ansi = Array.from({ length: 16 }, (_, i) => `c${i}`);
    expect(paletteColor(3, ansi)).toBe("c3");
    expect(paletteColor(16, ansi)).toBe("rgb(0,0,0)");
    expect(paletteColor(231, ansi)).toBe("rgb(255,255,255)");
    expect(paletteColor(232, ansi)).toBe("rgb(8,8,8)");
  });
});
