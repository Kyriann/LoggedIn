export type Protocol = "rdp" | "ssh" | "vnc" | "web" | "telnet" | "serial";

export const DEFAULT_PORTS: Record<Protocol, number> = { rdp: 3389, ssh: 22, vnc: 5900, web: 443, telnet: 23, serial: 0 };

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
  /** Identifiants partagés utilisés, le cas échéant. */
  credentialId?: string | null;
  credentialName?: string | null;
  /** Bastion SSH (rebond) utilisé pour joindre ce serveur. */
  jumpId?: string | null;
  jumpName?: string | null;
  /** Adresse MAC pour le Wake-on-LAN. */
  mac?: string | null;
  /** Vitesse du port série (bauds). */
  baud?: number | null;
  favorite?: boolean;
  /** Redirections de ports locales (SSH) */
  tunnels?: Tunnel[];
}

export interface Tunnel {
  localPort: number;
  remoteHost: string;
  remotePort: number;
}

export interface TunnelStatus extends Tunnel {
  error?: string | null;
}

export interface Credential {
  id: string;
  name: string;
  username?: string | null;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  /** Nombre de connexions qui les utilisent. */
  usedBy: number;
}

export interface CredentialInput {
  id?: string;
  name: string;
  username?: string;
  /** undefined : conserver ; "" : effacer */
  password?: string;
  privateKey?: string;
}

export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  isLink: boolean;
  size: number;
  /** Secondes depuis 1970 */
  modified?: number | null;
}

export interface SftpListing {
  path: string;
  entries: SftpEntry[];
}

export interface Folder {
  id: string;
  name: string;
  /** Dossier parent (sous-dossier) ; absent ou null à la racine. */
  parentId?: string | null;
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
  credentialId?: string | null;
  jumpId?: string | null;
  mac?: string;
  baud?: number;
  tunnels?: Tunnel[];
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
  /** Fond d'écran du serveur (désactivé par défaut : plus fluide). */
  wallpaper: boolean;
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
  /** Essayer les clés de l'agent SSH du système (OpenSSH, Pageant). */
  sshAgent: boolean;
  // RDP
  /** Bureau à distance dans l'onglet, ou dans le client Windows (mstsc) */
  rdpMode: "embedded" | "external";
  rdp: RdpOptions;
  // VNC
  vncScale: boolean;
  vncViewOnly: boolean;
  vncQuality: number;
  vncCompression: number;
  vncShared: boolean;
  /** Vérifie régulièrement que les serveurs répondent */
  checkAvailability: boolean;
  autoUpdate: boolean;
  /** Recherche périodique des mises à jour (minutes), 0 = au démarrage seulement */
  updateCheckMinutes: number;
  /** Langue de l'interface (par défaut, celle du système). */
  language?: "fr" | "en";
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
  /** Mots de passe chiffrés impossibles à récupérer (RDCMan hors du compte Windows d'origine). */
  passwordsSkipped: number;
}

export interface Snippet {
  id: string;
  name: string;
  command: string;
  /** Dossier de la commande ; absent : « sans dossier ». */
  folderId?: string | null;
}

/** Dossier de snippets ; `parentId` absent : à la racine. */
export interface SnippetFolder {
  id: string;
  name: string;
  parentId?: string | null;
}

export type LogEvent = "opened" | "failed" | "closed";

/** Ligne du journal des connexions (stocké dans le coffre chiffré). */
export interface LogEntry {
  at: number;
  connectionId: string;
  name: string;
  protocol: Protocol;
  host: string;
  port: number;
  username: string | null;
  event: LogEvent;
  detail: string | null;
}

export interface HelloStatus {
  available: boolean;
  enabled: boolean;
  /** Version portable : Windows Hello n'est pas proposé. */
  portable: boolean;
}

export interface GeneratedKey {
  privateKey: string;
  publicKey: string;
  fingerprint: string;
}

/** Machine trouvée par un scan réseau ou dans Active Directory. */
export interface Found {
  host: string;
  name?: string | null;
  ports: number[];
  os?: string | null;
  description?: string | null;
}
