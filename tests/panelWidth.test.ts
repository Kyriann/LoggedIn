import { beforeEach, describe, expect, it } from "vitest";
import { clampPanel, INFO_PANEL, loadPanelWidth, panelMax, storePanelWidth, TREE_PANEL } from "../src/panelWidth";

beforeEach(() => localStorage.clear());

describe("largeur des panneaux", () => {
  it("borne la largeur de l'arbre entre le minimum et le maximum", () => {
    expect(clampPanel(TREE_PANEL, 50, 1920)).toBe(TREE_PANEL.min);
    expect(clampPanel(TREE_PANEL, 5000, 1920)).toBe(640);
    expect(clampPanel(TREE_PANEL, 333.6, 1920)).toBe(334);
  });
  it("borne la largeur de la fiche à droite", () => {
    expect(clampPanel(INFO_PANEL, 100, 1920)).toBe(INFO_PANEL.min);
    expect(clampPanel(INFO_PANEL, 5000, 1920)).toBe(560);
    expect(clampPanel(INFO_PANEL, 5000, 1000)).toBe(350);
  });
  it("ne dépasse pas sa part d'une petite fenêtre", () => {
    expect(panelMax(TREE_PANEL, 800)).toBe(400);
    expect(clampPanel(TREE_PANEL, 600, 800)).toBe(400);
    expect(panelMax(TREE_PANEL, 300)).toBe(TREE_PANEL.min);
  });
  it("revient à la largeur par défaut si la valeur est illisible", () => {
    expect(clampPanel(TREE_PANEL, NaN)).toBe(TREE_PANEL.def);
    localStorage.setItem(INFO_PANEL.key, "abc");
    expect(loadPanelWidth(INFO_PANEL)).toBe(INFO_PANEL.def);
  });
  it("mémorise chaque panneau séparément", () => {
    expect(loadPanelWidth(TREE_PANEL)).toBe(TREE_PANEL.def);
    storePanelWidth(TREE_PANEL, 420);
    storePanelWidth(INFO_PANEL, 300);
    expect(loadPanelWidth(TREE_PANEL)).toBe(420);
    expect(loadPanelWidth(INFO_PANEL)).toBe(300);
  });
});
