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

export interface Settings {
  /** Minutes d'inactivité avant verrouillage, 0 = jamais */
  autoLockMinutes: number;
  terminalFontSize: number;
  confirmCloseSession: boolean;
}

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
}

export interface ImportReport {
  imported: number;
  skipped: number;
}
