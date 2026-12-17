import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import type { Found, GeneratedKey, HelloStatus, LogEntry, Snippet, SnippetFolder, TunnelStatus, ConnectionInput, Credential, CredentialInput, Folder, SftpListing, ImportReport, RdpOptions, Settings, SshEvent, VaultStatus } from "./types";
import { mock } from "./mock";
import { tr } from "./i18n";

export type Rect = { x: number; y: number; width: number; height: number };

/**
 * Accès au cœur Rust. Dans un simple navigateur (npm run dev), une version
 * de démonstration en mémoire prend le relais : rien n'y est chiffré.
 */
export const api = {
  status: (): Promise<VaultStatus> => (isTauri() ? invoke("vault_status") : mock.status()),
  create: (password: string): Promise<void> => (isTauri() ? invoke("vault_create", { password }) : mock.create(password)),
  isCommonPassword: (password: string): Promise<boolean> =>
    isTauri() ? invoke("vault_password_is_common", { password }) : mock.isCommonPassword(password),
  unlock: (password: string): Promise<void> => (isTauri() ? invoke("vault_unlock", { password }) : mock.unlock(password)),
  lock: (): Promise<void> => (isTauri() ? invoke("vault_lock") : mock.lock()),
  changePassword: (current: string, next: string): Promise<void> =>
    isTauri() ? invoke("vault_change_password", { current, new: next }) : mock.unlock(current),
  list: (): Promise<Folder[]> => (isTauri() ? invoke("list_connections") : mock.list()),
  saveConnection: (input: ConnectionInput): Promise<void> =>
    isTauri() ? invoke("save_connection", { input }) : mock.saveConnection(input),
  setFavorite: (id: string, favorite: boolean): Promise<void> =>
    isTauri() ? invoke("set_favorite", { id, favorite }) : mock.setFavorite(id, favorite),
  moveConnection: (id: string, folderId: string, beforeId?: string): Promise<void> =>
    isTauri() ? invoke("move_connection", { id, folderId, beforeId: beforeId ?? null }) : mock.moveConnection(id, folderId, beforeId),
  deleteConnections: (ids: string[]): Promise<void> =>
    isTauri() ? invoke("delete_connections", { ids }) : Promise.all(ids.map((id) => mock.deleteConnection(id))).then(() => undefined),
  deleteConnection: (id: string): Promise<void> => (isTauri() ? invoke("delete_connection", { id }) : mock.deleteConnection(id)),
  saveFolder: (id: string | null, name: string, parentId: string | null = null): Promise<void> =>
    isTauri() ? invoke("save_folder", { id, name, parentId }) : mock.saveFolder(id, name, parentId),
  moveFolder: (id: string, parentId: string | null, beforeId?: string): Promise<void> =>
    isTauri() ? invoke("move_folder", { id, parentId, beforeId: beforeId ?? null }) : mock.moveFolder(id, parentId, beforeId),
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

  /** Choisit le fichier à importer (JSON, CSV, confCons.xml de mRemoteNG ou .rdg de RDCMan). */
  async pickImportFile(): Promise<string | null> {
    if (!isTauri()) return "confCons.xml";
    return open({ multiple: false, filters: [{ name: "JSON, CSV, mRemoteNG, RDCMan", extensions: ["json", "csv", "xml", "rdg"] }] });
  },

  importVault: (path: string, sourcePassword?: string): Promise<ImportReport> =>
    isTauri() ? invoke("import_vault", { path, sourcePassword: sourcePassword || null }) : mock.importVault(),

  /** Ouvre une session SSH. Renvoie l'identifiant de session et l'état des redirections de ports. */
  sshOpen(connectionId: string, cols: number, rows: number, onEvent: (e: SshEvent) => void): Promise<{ sessionId: string; tunnels: TunnelStatus[] }> {
    if (!isTauri()) return mock.sshOpen(connectionId, onEvent);
    const channel = new Channel<SshEvent>();
    channel.onmessage = onEvent;
    const { sshKeepalive, sshTimeout, sshAgent } = loadSettings();
    return invoke("ssh_open", { connectionId, cols, rows, keepaliveSecs: sshKeepalive, timeoutSecs: sshTimeout, useAgent: sshAgent, onEvent: channel });
  },
  detachTab: (connectionId: string): Promise<void> =>
    isTauri() ? invoke("detach_tab", { connectionId }) : Promise.resolve(void window.open(`?detached=${encodeURIComponent(connectionId)}`, "_blank", "width=1100,height=720")),
  /** Appelé quand le coffre est verrouillé depuis n'importe quelle fenêtre. */
  onVaultLocked(cb: () => void): () => void {
    if (!isTauri()) return () => {};
    const off = listen("vault-locked", cb);
    return () => void off.then((f) => f());
  },
  /** Frappes au clavier dans une session RDP (fenêtre native, Windows) : activité. */
  onRdpActivity(cb: () => void): () => void {
    if (!isTauri()) return () => {};
    const off = listen("rdp-activity", cb);
    return () => void off.then((f) => f());
  },
  webOpen: (connectionId: string, r: Rect): Promise<string> => invoke("web_open", { connectionId, ...r }),
  webBounds: (label: string, r: Rect, visible: boolean): Promise<void> => invoke("web_bounds", { label, ...r, visible }),
  webReload: (label: string): Promise<void> => invoke("web_reload", { label }),
  webClose: (label: string): Promise<void> => invoke("web_close", { label }),
  /** Copie l'utilisateur ou le mot de passe sans le faire passer par l'interface. */
  copySecret: (connectionId: string, what: "username" | "password"): Promise<void> =>
    isTauri() ? invoke("copy_secret", { connectionId, what }) : Promise.resolve(),
  /** Terminal Telnet ou série ; la suite passe par sshWrite / sshResize / sshClose. */
  termOpen(connectionId: string, cols: number, rows: number, onEvent: (e: SshEvent) => void): Promise<string> {
    if (!isTauri()) return mock.sshOpen(connectionId, onEvent).then((r) => r.sessionId);
    const channel = new Channel<SshEvent>();
    channel.onmessage = onEvent;
    return invoke("term_open", { connectionId, cols, rows, timeoutSecs: loadSettings().sshTimeout, onEvent: channel });
  },
  serialPorts: (): Promise<string[]> => (isTauri() ? invoke("serial_ports") : Promise.resolve(["COM1", "COM3"])),
  wakeOnLan: (connectionId: string): Promise<void> =>
    isTauri() ? invoke("wake_on_lan", { connectionId }) : new Promise((r) => setTimeout(r, 300)),
  discoverScan: (range: string, ports: number[]): Promise<Found[]> =>
    isTauri() ? invoke("discover_scan", { range, ports }) : mock.discoverScan(range, ports),
  discoverAd: (base: string | null): Promise<Found[]> => (isTauri() ? invoke("discover_ad", { base }) : mock.discoverAd()),
  sshGenerateKey: (comment: string): Promise<GeneratedKey> =>
    isTauri() ? invoke("ssh_generate_key", { comment }) : mock.sshGenerateKey(comment),
  sshPublicKey: (connectionId: string): Promise<string> =>
    isTauri() ? invoke("ssh_public_key", { connectionId }) : mock.sshPublicKey(),
  sshWrite: (sessionId: string, data: string): Promise<void> =>
    isTauri() ? invoke("ssh_write", { sessionId, data }) : mock.sshWrite(sessionId, data),
  sshResize: (sessionId: string, cols: number, rows: number): Promise<void> =>
    isTauri() ? invoke("ssh_resize", { sessionId, cols, rows }) : Promise.resolve(),
  sshClose: (sessionId: string): Promise<void> => (isTauri() ? invoke("ssh_close", { sessionId }) : Promise.resolve()),
  forgetFingerprint: (connectionId: string): Promise<void> =>
    isTauri() ? invoke("forget_fingerprint", { connectionId }) : Promise.resolve(),

  listCredentials: (): Promise<Credential[]> => (isTauri() ? invoke("list_credentials") : mock.listCredentials()),
  saveCredential: (input: CredentialInput): Promise<void> =>
    isTauri() ? invoke("save_credential", { input }) : mock.saveCredential(input),
  deleteCredential: (id: string): Promise<void> => (isTauri() ? invoke("delete_credential", { id }) : mock.deleteCredential(id)),

  sftpList: (sessionId: string, path?: string): Promise<SftpListing> =>
    isTauri() ? invoke("sftp_list", { sessionId, path: path ?? null }) : mock.sftpList(path),
  /** Télécharge un fichier distant après avoir demandé où l'enregistrer. Renvoie la taille, ou null si annulé. */
  async sftpDownload(sessionId: string, remote: string, name: string): Promise<number | null> {
    if (!isTauri()) return mock.sftpDelay(1);
    const local = await save({ defaultPath: name });
    if (!local) return null;
    return invoke("sftp_download", { sessionId, remote, local });
  },
  /** Envoie des fichiers locaux (choisis dans une boîte de dialogue si `locals` est absent). */
  async sftpUpload(sessionId: string, remoteDir: string, locals?: string[]): Promise<number | null> {
    if (!isTauri()) return mock.sftpDelay(1);
    if (!locals) {
      const picked = await open({ multiple: true });
      if (!picked) return null;
      locals = Array.isArray(picked) ? picked : [picked];
    }
    return invoke("sftp_upload", { sessionId, locals, remoteDir });
  },
  sftpMkdir: (sessionId: string, path: string): Promise<void> =>
    isTauri() ? invoke("sftp_mkdir", { sessionId, path }) : mock.sftpDelay(undefined),
  sftpRename: (sessionId: string, from: string, to: string): Promise<void> =>
    isTauri() ? invoke("sftp_rename", { sessionId, from, to }) : mock.sftpDelay(undefined),
  sftpDelete: (sessionId: string, path: string, isDir: boolean): Promise<void> =>
    isTauri() ? invoke("sftp_delete", { sessionId, path, isDir }) : mock.sftpDelay(undefined),

  /** Ouvre le bureau à distance dans l'onglet. Renvoie l'identifiant de session. */
  async rdpOpen(
    connectionId: string,
    width: number,
    height: number,
    clipboard: boolean,
    redirect: { audio: boolean; drives: boolean; printers: boolean; wallpaper: boolean },
    onFrame: (data: ArrayBuffer) => void,
    onEvent: (e: RdpEvent) => void,
    onCursor: (cursor: string) => void = () => {},
  ): Promise<RdpLink> {
    if (!isTauri()) return mock.rdpOpen(width, height, onFrame, onEvent).then((id) => ({ id, send: () => true, close: () => {} }));
    const events = new Channel<RdpEvent>();
    events.onmessage = onEvent;
    const opened = await invoke<{ sessionId: string; port: number; token: string }>("rdp_open", { connectionId, width, height, clipboard, redirect, onEvent: events });
    // Images et entrées passent par un WebSocket local : bien plus rapide que l'IPC sous WebView2.
    const ws = new WebSocket(`ws://127.0.0.1:${opened.port}/${opened.token}`);
    ws.binaryType = "arraybuffer";
    const ack = new ArrayBuffer(0);
    ws.onmessage = (m) => {
      if (typeof m.data === "string") return void onCursor(rdpCursorStyle(m.data));
      if (!(m.data instanceof ArrayBuffer)) return;
      onFrame(m.data);
      // Accusé : le cœur n'envoie pas plus d'images que l'interface n'en affiche.
      ws.send(ack);
    };
    return {
      id: opened.sessionId,
      send: (ops: RdpInputOp[]) => {
        if (ws.readyState !== WebSocket.OPEN) return false;
        ws.send(JSON.stringify(ops));
        return true;
      },
      close: () => ws.close(),
    };
  },
  rdpInput: (sessionId: string, ops: RdpInputOp[]): Promise<void> =>
    isTauri() ? invoke("rdp_input", { sessionId, ops }) : Promise.resolve(),
  rdpResize: (sessionId: string, width: number, height: number): Promise<void> =>
    isTauri() ? invoke("rdp_resize", { sessionId, width, height }) : mock.rdpResize(width, height),
  rdpFocus: (sessionId: string, focused: boolean): Promise<void> =>
    isTauri() ? invoke("rdp_focus", { sessionId, focused }) : Promise.resolve(),
  /** Windows : une fenêtre native prend le clavier de la session (voir kbcapture.rs). */
  rdpCaptureKeyboard: (sessionId: string): Promise<boolean> =>
    isTauri() ? invoke("rdp_capture_keyboard", { sessionId }) : Promise.resolve(false),
  rdpWinMask: (): Promise<void> => (isTauri() ? invoke("rdp_win_mask") : Promise.resolve()),
  rdpClose: (sessionId: string): Promise<void> => (isTauri() ? invoke("rdp_close", { sessionId }) : Promise.resolve()),

  helloStatus: (): Promise<HelloStatus> => (isTauri() ? invoke("hello_status") : mock.helloStatus()),
  helloEnable: (): Promise<void> => (isTauri() ? invoke("hello_enable") : mock.helloSet(true)),
  helloDisable: (): Promise<void> => (isTauri() ? invoke("hello_disable") : mock.helloSet(false)),
  unlockHello: (): Promise<void> => (isTauri() ? invoke("vault_unlock_hello") : mock.unlock("hello-mock")),
  listHistory: (): Promise<LogEntry[]> => (isTauri() ? invoke("list_history") : mock.listHistory()),
  clearHistory: (): Promise<void> => (isTauri() ? invoke("clear_history") : mock.clearHistory()),
  listSnippets: (): Promise<Snippet[]> => (isTauri() ? invoke("list_snippets") : mock.listSnippets()),
  listSnippetFolders: (): Promise<SnippetFolder[]> => (isTauri() ? invoke("list_snippet_folders") : mock.listSnippetFolders()),
  saveSnippet: (id: string | undefined, name: string, command: string, folderId?: string | null): Promise<void> =>
    isTauri() ? invoke("save_snippet", { id: id ?? null, name, command, folderId: folderId ?? null }) : mock.saveSnippet(id, name, command, folderId),
  deleteSnippet: (id: string): Promise<void> => (isTauri() ? invoke("delete_snippet", { id }) : mock.deleteSnippet(id)),
  deleteSnippets: (ids: string[]): Promise<void> => (isTauri() ? invoke("delete_snippets", { ids }) : mock.deleteSnippets(ids)),
  /** Déplace des snippets (dans l'ordre donné) vers un dossier (null : sans dossier), avant `beforeId` ou à la fin. */
  moveSnippets: (ids: string[], folderId: string | null, beforeId?: string): Promise<void> =>
    isTauri() ? invoke("move_snippets", { ids, folderId, beforeId: beforeId ?? null }) : mock.moveSnippets(ids, folderId, beforeId),
  /** Crée un dossier dans `parentId` (racine si absent) ou renomme le dossier `id`. */
  saveSnippetFolder: (id: string | undefined, name: string, parentId?: string | null): Promise<string> =>
    isTauri() ? invoke("save_snippet_folder", { id: id ?? null, name, parentId: parentId ?? null }) : mock.saveSnippetFolder(id, name, parentId),
  moveSnippetFolder: (id: string, parentId: string | null, beforeId?: string): Promise<void> =>
    isTauri() ? invoke("move_snippet_folder", { id, parentId, beforeId: beforeId ?? null }) : mock.moveSnippetFolder(id, parentId, beforeId),
  deleteSnippetFolder: (id: string, withSnippets: boolean): Promise<void> =>
    isTauri() ? invoke("delete_snippet_folder", { id, withSnippets }) : mock.deleteSnippetFolder(id, withSnippets),
  /** Temps de réponse TCP de chaque connexion (ms), ou null si injoignable. */
  checkHosts: (): Promise<Record<string, number | null>> => (isTauri() ? invoke("check_hosts") : mock.checkHosts()),

  rdpLaunch: (connectionId: string, options: RdpOptions = loadSettings().rdp): Promise<void> =>
    isTauri() ? invoke("rdp_launch", { connectionId, options }) : mock.rdpLaunch(),
  vncOpen: (connectionId: string): Promise<{ url: string }> =>
    isTauri() ? invoke("vnc_open", { connectionId }) : mock.vncOpen(),
};

/**
 * Forme du pointeur envoyée par le serveur RDP, en valeur CSS `cursor` pour le canevas.
 * Seule une image PNG en base64 est acceptée ; tout le reste donne la flèche normale.
 */
export function rdpCursorStyle(message: string): string {
  try {
    const m = JSON.parse(message) as { c?: string; url?: unknown; x?: unknown; y?: unknown };
    if (m.c === "none") return "none";
    if (m.c === "url" && typeof m.url === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(m.url)) {
      const x = Number.isInteger(m.x) ? Math.max(0, Number(m.x)) : 0;
      const y = Number.isInteger(m.y) ? Math.max(0, Number(m.y)) : 0;
      return `url("${m.url}") ${x} ${y}, default`;
    }
  } catch {
    /* message illisible : flèche normale */
  }
  return "default";
}

export type RdpEvent =
  | { type: "connected"; width: number; height: number }
  /** Le serveur ne redimensionne pas en cours de session : rouvrir à la taille de l'onglet. */
  | { type: "resizeUnsupported"; width: number; height: number }
  | { type: "closed"; reason?: string | null };
/** Session RDP ouverte : `send` renvoie false tant que la liaison locale n'est pas prête. */
export interface RdpLink {
  id: string;
  send: (ops: RdpInputOp[]) => boolean;
  close: () => void;
}
export type RdpInputOp =
  | { t: "move"; x: number; y: number }
  | { t: "button"; button: number; down: boolean }
  | { t: "wheel"; vertical: boolean; delta: number }
  | { t: "key"; code: number; down: boolean }
  /** État de Ctrl, Maj et Alt au moment d'un clic (Ctrl+clic, Maj+clic…). */
  | { t: "mods"; ctrl: boolean; shift: boolean; alt: boolean }
  /** Verr. Num, Verr. Maj et Arrêt défil de ce PC (pavé numérique). */
  | { t: "locks"; num: boolean; caps: boolean; scroll: boolean }
  | { t: "pause" }
  | { t: "unicode"; ch: string; down: boolean }
  | { t: "releaseAll" };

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
  sshAgent: true,
  rdpMode: "embedded",
  rdp: { fullscreen: true, width: 0, height: 0, multimon: false, clipboard: true, drives: false, printers: false, audio: "local", admin: false, wallpaper: false },
  vncScale: true,
  vncViewOnly: false,
  vncQuality: 6,
  vncCompression: 2,
  vncShared: true,
  checkAvailability: true,
  autoUpdate: true,
  updateCheckMinutes: 60,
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



/** Message d'erreur affichable, traduit si le cœur Rust l'a écrit en français. */
export function errorMessage(e: unknown): string {
  return tr(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inconnue");
}
