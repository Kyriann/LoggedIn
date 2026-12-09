import { describe, expect, it } from "vitest";
import { webUrl } from "../src/components/WebConsole";
import type { Connection } from "../src/types";

const c = (host: string, port: number): Connection => ({ id: "x", name: "x", protocol: "web", host, port, hasPassword: false, hasPrivateKey: false });

describe("adresse des consoles web", () => {
  it("garde une adresse complète telle quelle", () => {
    expect(webUrl(c("https://ilo.corp.local/login", 443))).toBe("https://ilo.corp.local/login");
    expect(webUrl(c("http://10.0.0.5", 80))).toBe("http://10.0.0.5");
  });
  it("construit l'adresse depuis l'hôte et le port (même règle que le cœur Rust)", () => {
    expect(webUrl(c("ilo01", 443))).toBe("https://ilo01/");
    expect(webUrl(c("ilo01", 80))).toBe("http://ilo01/");
    expect(webUrl(c("idrac", 8443))).toBe("https://idrac:8443/");
  });
});
