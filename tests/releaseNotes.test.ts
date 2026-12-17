import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { notesForLanguage } from "../src/releaseNotes";

/** Sections du CHANGELOG, telles que la fenêtre de mise à jour les reçoit. */
function sections(): { version: string; notes: string }[] {
  const text = readFileSync(resolve(__dirname, "../CHANGELOG.md"), "utf8");
  return text.split(/^## /m).slice(1).map((s) => {
    const [version, ...rest] = s.split("\n");
    return { version: version.trim(), notes: rest.join("\n").trim() };
  });
}

describe("notes de version dans la langue choisie", () => {
  const all = sections();

  it("lit bien les sections du CHANGELOG", () => {
    expect(all.length).toBeGreaterThan(10);
  });

  // Chaque section liste les lignes en français, puis les mêmes en anglais.
  for (const { version, notes } of all) {
    it(`sépare le français et l'anglais de la ${version}`, () => {
      const lines = notes.split("\n").filter((l) => l.trim());
      const half = lines.length / 2;
      expect(notesForLanguage(notes, "fr")).toBe(lines.slice(0, half).join("\n"));
      expect(notesForLanguage(notes, "en")).toBe(lines.slice(half).join("\n"));
    });
  }

  it("renvoie tout le texte s'il n'est que dans une langue", () => {
    const fr = "- Correction de l'affichage des onglets.\n- Le coffre se verrouille plus vite.";
    expect(notesForLanguage(fr, "en")).toBe(fr);
    const en = "- Fixed the tab display.\n- The vault locks faster.";
    expect(notesForLanguage(en, "fr")).toBe(en);
  });

  it("gère l'absence de notes et une seule ligne", () => {
    expect(notesForLanguage(undefined, "fr")).toBeUndefined();
    expect(notesForLanguage("", "en")).toBe("");
    expect(notesForLanguage("- Corrections diverses.", "en")).toBe("- Corrections diverses.");
  });

  it("accepte les fins de ligne Windows", () => {
    const notes = "- Les onglets défilent quand la fenêtre est étroite.\r\n- Tabs scroll when the window is narrow.";
    expect(notesForLanguage(notes, "fr")).toBe("- Les onglets défilent quand la fenêtre est étroite.");
    expect(notesForLanguage(notes, "en")).toBe("- Tabs scroll when the window is narrow.");
  });
});
