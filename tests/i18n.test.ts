import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Vérifie que chaque texte passé à tr("…") a une traduction anglaise.
const root = path.resolve(__dirname, "..");
const i18n = fs.readFileSync(path.join(root, "src/i18n.ts"), "utf8");
const keys = new Set([...i18n.matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*:/gm)].map((m) => JSON.parse(`"${m[1]}"`) as string));
const patterns = [...i18n.matchAll(/^\s*\[\/(.*)\/,/gm)].map((m) => new RegExp(m[1]));

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) && e.name !== "i18n.ts" ? [p] : [];
  });
}

describe("traductions", () => {
  it("chaque tr(\"…\") de l'interface a son équivalent anglais", () => {
    const missing: string[] = [];
    for (const f of sources(path.join(root, "src"))) {
      for (const m of fs.readFileSync(f, "utf8").matchAll(/\btr\(\s*("(?:[^"\\]|\\.)*")/g)) {
        const fr = JSON.parse(m[1]) as string;
        if (!keys.has(fr) && !patterns.some((r) => r.test(fr))) missing.push(`${path.relative(root, f)} : ${fr}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("remplace les variables {nom}", async () => {
    const { tr } = await import("../src/i18n");
    expect(tr("{n} connexion(s)", { n: 3 })).toMatch(/3/);
  });
});
