import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { releaseDateLabel } from "../src/components/AboutDialog";
import { APP_BUILD_DATE, RELEASES_URL } from "../src/updater";

describe("fenêtre À propos", () => {
  it("affiche la date de publication dans la langue de l'interface", () => {
    expect(releaseDateLabel("2026-12-18T10:00:00Z", "fr")).toBe("18 décembre 2026");
    expect(releaseDateLabel("2026-12-18T10:00:00Z", "en")).toBe("18 December 2026");
    expect(releaseDateLabel("pas une date", "fr")).toBe("—");
  });

  it("connaît la date de compilation", () => {
    expect(Number.isNaN(new Date(APP_BUILD_DATE).getTime())).toBe(false);
  });

  it("affiche la même page des versions que celle ouverte par le cœur Rust", () => {
    const rust = readFileSync("src-tauri/src/portable.rs", "utf8");
    expect(rust).toContain(`pub const RELEASES_URL: &str = "${RELEASES_URL}";`);
  });
});
