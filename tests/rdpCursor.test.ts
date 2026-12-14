import { describe, expect, it } from "vitest";
import { rdpCursorStyle } from "../src/api";

describe("rdpCursorStyle", () => {
  it("applique l'image du pointeur distant avec son point actif", () => {
    const url = "data:image/png;base64,iVBORw0KGgo=";
    expect(rdpCursorStyle(JSON.stringify({ c: "url", url, x: 3, y: 7 }))).toBe(`url("${url}") 3 7, default`);
  });
  it("masque ou rétablit la flèche", () => {
    expect(rdpCursorStyle('{"c":"none"}')).toBe("none");
    expect(rdpCursorStyle('{"c":"default"}')).toBe("default");
  });
  it("refuse tout ce qui n'est pas une image PNG en base64", () => {
    expect(rdpCursorStyle(JSON.stringify({ c: "url", url: 'data:image/png;base64,AA") , url("https://exemple.invalid/x' }))).toBe("default");
    expect(rdpCursorStyle(JSON.stringify({ c: "url", url: "https://exemple.invalid/x.png" }))).toBe("default");
    expect(rdpCursorStyle("pas du json")).toBe("default");
  });
});
