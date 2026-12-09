import { describe, expect, it } from "vitest";
import { generatePassword } from "../src/components/PasswordField";

describe("générateur de mots de passe", () => {
  it("respecte la longueur et contient chaque famille de caractères", () => {
    for (const len of [8, 12, 20, 64]) {
      const p = generatePassword(len);
      expect(p).toHaveLength(len);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[2-9]/);
      expect(p).toMatch(/[!#$%&*+\-=?@^_]/);
    }
  });

  it("évite les caractères ambigus (l, I, O, 0, 1)", () => {
    const all = Array.from({ length: 200 }, () => generatePassword(32)).join("");
    expect(all).not.toMatch(/[lIO01]/);
  });

  it("ne produit pas deux fois le même mot de passe", () => {
    const set = new Set(Array.from({ length: 500 }, () => generatePassword()));
    expect(set.size).toBe(500);
  });
});
