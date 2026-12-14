import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings, errorMessage, loadSettings, storeSettings } from "../src/api";
import { tr } from "../src/i18n";

describe("réglages", () => {
  beforeEach(() => localStorage.clear());

  it("donne les valeurs par défaut sans réglages enregistrés", () => {
    expect(loadSettings()).toEqual(defaultSettings);
  });

  it("complète d'anciens réglages avec les nouvelles options (y compris RDP)", () => {
    localStorage.setItem("loggedin.settings", JSON.stringify({ theme: "light", rdp: { clipboard: false } }));
    const s = loadSettings();
    expect(s.theme).toBe("light");
    expect(s.rdp.clipboard).toBe(false);
    expect(s.rdp.audio).toBe(defaultSettings.rdp.audio);
    expect(s.autoLockMinutes).toBe(defaultSettings.autoLockMinutes);
  });

  it("résiste à des réglages illisibles", () => {
    localStorage.setItem("loggedin.settings", "{pas du json");
    expect(loadSettings()).toEqual(defaultSettings);
  });

  it("relit ce qui a été enregistré", () => {
    storeSettings({ ...defaultSettings, terminalFontSize: 18 });
    expect(loadSettings().terminalFontSize).toBe(18);
  });

  it("les lecteurs et imprimantes RDP sont désactivés par défaut, le son activé", () => {
    expect(defaultSettings.rdp.drives).toBe(false);
    expect(defaultSettings.rdp.printers).toBe(false);
    expect(defaultSettings.rdp.audio).toBe("local");
  });

  it("met en forme les erreurs", () => {
    expect(errorMessage("Coffre verrouillé")).toBe("Coffre verrouillé");
    expect(errorMessage(new Error("boum"))).toBe("boum");
    expect(errorMessage(42)).toBe(tr("Erreur inconnue"));
    // Les erreurs du cœur Rust passent par la traduction.
    const common = "Ce mot de passe maître est trop courant : choisissez-en un plus difficile à deviner.";
    expect(errorMessage(common)).toBe(tr(common));
  });
});
