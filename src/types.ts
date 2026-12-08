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
  description?: string;
}

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
}

export interface ImportReport {
  imported: number;
  skipped: number;
}
