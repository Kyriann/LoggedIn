import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { ConnectionInput, Folder, ImportReport, RdpOptions, Settings, SshEvent, VaultStatus } from "./types";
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
  changePassword: (current: string, next: string): Promise<void> =>
    isTauri() ? invoke("vault_change_password", { current, new: next }) : mock.unlock(current),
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

  /** Choisit le fichier à importer (JSON, CSV ou confCons.xml de mRemoteNG). */
  async pickImportFile(): Promise<string | null> {
    if (!isTauri()) return "confCons.xml";
    return open({ multiple: false, filters: [{ name: "JSON, CSV ou XML mRemoteNG", extensions: ["json", "csv", "xml"] }] });
  },

  importVault: (path: string, sourcePassword?: string): Promise<ImportReport> =>
    isTauri() ? invoke("import_vault", { path, sourcePassword: sourcePassword || null }) : mock.importVault(),

  /** Ouvre une session SSH. Renvoie l'identifiant de session. */
  sshOpen(connectionId: string, cols: number, rows: number, onEvent: (e: SshEvent) => void): Promise<string> {
    if (!isTauri()) return mock.sshOpen(connectionId, onEvent);
    const channel = new Channel<SshEvent>();
    channel.onmessage = onEvent;
    const { sshKeepalive, sshTimeout } = loadSettings();
    return invoke("ssh_open", { connectionId, cols, rows, keepaliveSecs: sshKeepalive, timeoutSecs: sshTimeout, onEvent: channel });
  },
  sshWrite: (sessionId: string, data: string): Promise<void> =>
    isTauri() ? invoke("ssh_write", { sessionId, data }) : mock.sshWrite(sessionId, data),
  sshResize: (sessionId: string, cols: number, rows: number): Promise<void> =>
    isTauri() ? invoke("ssh_resize", { sessionId, cols, rows }) : Promise.resolve(),
  sshClose: (sessionId: string): Promise<void> => (isTauri() ? invoke("ssh_close", { sessionId }) : Promise.resolve()),
  forgetFingerprint: (connectionId: string): Promise<void> =>
    isTauri() ? invoke("forget_fingerprint", { connectionId }) : Promise.resolve(),

  rdpLaunch: (connectionId: string, options: RdpOptions = loadSettings().rdp): Promise<void> =>
    isTauri() ? invoke("rdp_launch", { connectionId, options }) : mock.rdpLaunch(),
  vncOpen: (connectionId: string): Promise<{ url: string }> =>
    isTauri() ? invoke("vnc_open", { connectionId }) : mock.vncOpen(),
};

const SETTINGS_KEY = "loggedin.settings";
export const defaultSettings: Settings = {
  restoreTabs: true,
  confirmCloseSession: true,
  showInfoPanel: true,
  theme: "dark",
  accent: "#7c5cff",
  uiScale: 100,
  terminalFontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
  terminalFontSize: 14,
  cursorStyle: "block",
  cursorBlink: true,
  scrollback: 10000,
  copyOnSelect: false,
  rightClickPaste: true,
  sshKeepalive: 30,
  sshTimeout: 15,
  rdp: { fullscreen: true, width: 0, height: 0, multimon: false, clipboard: true, drives: false, printers: false, audio: "local", admin: false },
  vncScale: true,
  vncViewOnly: false,
  vncQuality: 6,
  vncCompression: 2,
  vncShared: true,
  autoLockMinutes: 15,
  lockOnMinimize: false,
};

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return { ...defaultSettings, ...saved, rdp: { ...defaultSettings.rdp, ...saved.rdp } };
  } catch {
    return defaultSettings;
  }
}

export function storeSettings(s: Settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}



export function errorMessage(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inconnue";
}
