import { describe, expect, it } from "vitest";
import { allowsSeveralSessions, connIdOf, newTabId, tabLabel, tabNumber } from "../src/tabs";

describe("onglets multiples vers la même connexion", () => {
  it("le premier onglet porte l'identifiant de la connexion", () => {
    expect(newTabId("srv", [])).toBe("srv");
    expect(newTabId("srv", ["autre"])).toBe("srv");
  });
  it("une 2e, 3e session prend le premier numéro libre", () => {
    expect(newTabId("srv", ["srv"])).toBe("srv#2");
    expect(newTabId("srv", ["srv", "srv#2"])).toBe("srv#3");
    expect(newTabId("srv", ["srv", "srv#3"])).toBe("srv#2");
  });
  it("retrouve la connexion et le numéro", () => {
    expect(connIdOf("srv#2")).toBe("srv");
    expect(connIdOf("srv")).toBe("srv");
    expect(tabNumber("srv")).toBe(1);
    expect(tabNumber("srv#3")).toBe(3);
  });
  it("numérote le nom affiché des sessions supplémentaires", () => {
    expect(tabLabel("web-01", "a")).toBe("web-01");
    expect(tabLabel("web-01", "a#2")).toBe("web-01 (2)");
  });
  it("seuls SSH et Telnet acceptent plusieurs sessions", () => {
    expect(allowsSeveralSessions("ssh")).toBe(true);
    expect(allowsSeveralSessions("telnet")).toBe(true);
    for (const p of ["rdp", "vnc", "web", "serial"]) expect(allowsSeveralSessions(p)).toBe(false);
  });
});
