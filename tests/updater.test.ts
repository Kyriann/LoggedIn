import { describe, expect, it } from "vitest";
import { defaultSettings } from "../src/api";
import { shouldPromptUpdate, UPDATE_IDLE_MS, UPDATE_INTERVALS } from "../src/updater";

describe("recherche périodique des mises à jour", () => {
  it("vérifie par défaut toutes les heures, avec un intervalle proposé dans la liste", () => {
    expect(defaultSettings.updateCheckMinutes).toBe(60);
    expect(UPDATE_INTERVALS).toContain(defaultSettings.updateCheckMinutes);
    expect(UPDATE_INTERVALS).toContain(0);
  });

  it("propose une nouvelle version quand l'utilisateur fait une pause", () => {
    expect(shouldPromptUpdate({ found: "1.2.0", busy: false, idleMs: UPDATE_IDLE_MS })).toBe(true);
  });

  it("ne repropose pas une version repoussée avec « Plus tard »", () => {
    expect(shouldPromptUpdate({ found: "1.2.0", dismissed: "1.2.0", busy: false, idleMs: UPDATE_IDLE_MS * 10 })).toBe(false);
  });

  it("propose quand même une version plus récente que celle repoussée", () => {
    expect(shouldPromptUpdate({ found: "1.3.0", dismissed: "1.2.0", busy: false, idleMs: UPDATE_IDLE_MS })).toBe(true);
  });

  it("attend pendant une frappe ou quand une autre fenêtre est ouverte", () => {
    expect(shouldPromptUpdate({ found: "1.2.0", busy: false, idleMs: 1_000 })).toBe(false);
    expect(shouldPromptUpdate({ found: "1.2.0", busy: true, idleMs: UPDATE_IDLE_MS * 10 })).toBe(false);
  });
});
