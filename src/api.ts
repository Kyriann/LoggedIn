import { invoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { ConnectionInput, Folder, ImportReport, VaultStatus } from "./types";
import { mock } from "./mock";

/**
 * Accès au cœur Rust. Dans un simple navigateur (npm run dev), une version
 * de démonstration en mémoire prend le relais : rien n'y est chiffré.
 */
export const api = {
  status: (): Promise<VaultStatus> => (isTauri() ? invoke("vault_status") : mock.status()),
  create: (password: string): Promise<void> => (isTauri() ? invoke("vault_create", { password }) : mock.create(password)),
  unlock: (password: string): Promise<void> => (isTauri() ? invoke("vault_unlock", { password }) : mock.unlock(password)),
  lock: (): Promise<void> => (isTauri() ? invoke("vault_lock") : mock.lock()),
  list: (): Promise<Folder[]> => (isTauri() ? invoke("list_connections") : mock.list()),
  saveConnection: (input: ConnectionInput): Promise<void> =>
    isTauri() ? invoke("save_connection", { input }) : mock.saveConnection(input),
  deleteConnection: (id: string): Promise<void> => (isTauri() ? invoke("delete_connection", { id }) : mock.deleteConnection(id)),
  saveFolder: (id: string | null, name: string): Promise<void> =>
    isTauri() ? invoke("save_folder", { id, name }) : mock.saveFolder(id, name),
  deleteFolder: (id: string): Promise<void> => (isTauri() ? invoke("delete_folder", { id }) : mock.deleteFolder(id)),

  /** Ouvre la boîte de dialogue d'export. Renvoie le nombre de connexions exportées, ou null si annulé. */
  async exportVault(format: "json" | "csv", includePasswords: boolean): Promise<number | null> {
    const date = new Date().toISOString().slice(0, 10);
    if (!isTauri()) return mock.exportVault(format, includePasswords, `loggedin-${date}.${format}`);
    const path = await save({
      defaultPath: `loggedin-${date}.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    if (!path) return null;
    return invoke("export_vault", { path, includePasswords });
  },

  /** Ouvre la boîte de dialogue d'import (JSON ou CSV, dont CSV mRemoteNG). */
  async importVault(): Promise<ImportReport | null> {
    if (!isTauri()) return mock.importVault();
    const path = await open({ multiple: false, filters: [{ name: "JSON ou CSV", extensions: ["json", "csv"] }] });
    if (!path) return null;
    return invoke("import_vault", { path });
  },
};

export function errorMessage(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inconnue";
}
