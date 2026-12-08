export type Protocol = "rdp" | "ssh" | "vnc";

export const DEFAULT_PORTS: Record<Protocol, number> = { rdp: 3389, ssh: 22, vnc: 5900 };

export interface Connection {
  id: string;
  name: string;
  protocol: Protocol;
  host: string;
  port: number;
  username?: string | null;
  description?: string | null;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  fingerprint?: string | null;
}

export interface Folder {
  id: string;
  name: string;
  connections: Connection[];
}

export interface ConnectionInput {
  id?: string;
  folderId: string;
  name: string;
  protocol: Protocol;
  host: string;
  port?: number;
  username?: string;
  /** undefined : conserver ; "" : effacer */
  password?: string;
  /** Même logique que password */
  privateKey?: string;
  description?: string;
}

export type SshEvent = { type: "data"; data: string } | { type: "closed"; reason?: string | null };

export interface RdpOptions {
  fullscreen: boolean;
  /** 0 × 0 = automatique */
  width: number;
  height: number;
  multimon: boolean;
  clipboard: boolean;
  drives: boolean;
  printers: boolean;
  audio: "local" | "remote" | "off";
  admin: boolean;
}

export interface Settings {
  // Général
  restoreTabs: boolean;
  confirmCloseSession: boolean;
  showInfoPanel: boolean;
  // Apparence
  theme: "dark" | "light" | "system";
  accent: string;
  uiScale: number;
  // Terminal / SSH
  terminalFontFamily: string;
  terminalFontSize: number;
  cursorStyle: "block" | "bar" | "underline";
  cursorBlink: boolean;
  scrollback: number;
  copyOnSelect: boolean;
  rightClickPaste: boolean;
  sshKeepalive: number;
  sshTimeout: number;
  // RDP
  rdp: RdpOptions;
  // VNC
  vncScale: boolean;
  vncViewOnly: boolean;
  vncQuality: number;
  vncCompression: number;
  vncShared: boolean;
  // Sécurité
  /** Minutes d'inactivité avant verrouillage, 0 = jamais */
  autoLockMinutes: number;
  lockOnMinimize: boolean;
}

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
}

export interface ImportReport {
  imported: number;
  skipped: number;
}
