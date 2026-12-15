import { beforeEach, describe, expect, it } from "vitest";
import { clampTreeWidth, loadTreeWidth, storeTreeWidth, TREE_WIDTH_DEFAULT, TREE_WIDTH_KEY, TREE_WIDTH_MIN, treeWidthMax } from "../src/treeWidth";

beforeEach(() => localStorage.clear());

describe("largeur de l'arbre", () => {
  it("borne la largeur entre le minimum et le maximum", () => {
    expect(clampTreeWidth(50, 1920)).toBe(TREE_WIDTH_MIN);
    expect(clampTreeWidth(5000, 1920)).toBe(640);
    expect(clampTreeWidth(333.6, 1920)).toBe(334);
  });
  it("ne dépasse pas la moitié d'une petite fenêtre", () => {
    expect(treeWidthMax(800)).toBe(400);
    expect(clampTreeWidth(600, 800)).toBe(400);
    expect(treeWidthMax(300)).toBe(TREE_WIDTH_MIN);
  });
  it("revient à la largeur par défaut si la valeur est illisible", () => {
    expect(clampTreeWidth(NaN)).toBe(TREE_WIDTH_DEFAULT);
    localStorage.setItem(TREE_WIDTH_KEY, "abc");
    expect(loadTreeWidth()).toBe(TREE_WIDTH_DEFAULT);
  });
  it("mémorise la largeur choisie", () => {
    expect(loadTreeWidth()).toBe(TREE_WIDTH_DEFAULT);
    storeTreeWidth(420);
    expect(loadTreeWidth()).toBe(420);
  });
});
