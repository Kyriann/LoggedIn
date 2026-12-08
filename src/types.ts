export type Protocol = "rdp" | "ssh" | "vnc";

export interface Connection {
  id: string;
  name: string;
  protocol: Protocol;
  host: string;
  port: number;
  username?: string | null;
  description?: string | null;
}

export interface Folder {
  id: string;
  name: string;
  connections: Connection[];
}
