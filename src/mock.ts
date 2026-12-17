// Données de démonstration pour l'aperçu dans un navigateur (sans Tauri).
import type { LogEntry, Snippet, SnippetFolder, Connection, ConnectionInput, Credential, CredentialInput, Folder, SftpListing, ImportReport, SshEvent, VaultStatus } from "./types";
import { DEFAULT_PORTS } from "./types";
import { isWithin } from "./folders";

let unlocked = false;
let exists = new URLSearchParams(location.search).get("vault") !== "new";
let folders: Folder[] = [
  {
    id: "prod",
    name: "Production",
    connections: [
      { id: "srv-ad01", name: "SRV-AD01", protocol: "rdp", host: "10.0.0.10", port: 3389, username: "CORP\\admin", description: "Contrôleur de domaine", hasPassword: true, hasPrivateKey: false, mac: "00:1A:2B:3C:4D:5E" },
      { id: "web-prod-01", name: "web-prod-01", protocol: "ssh", host: "10.0.1.21", port: 22, username: "admin", description: "Serveur web Nginx", hasPassword: false, hasPrivateKey: true, fingerprint: "SHA256:q1Y8m0bVd3cJx9kE2t4Pz7wR5nH6uL0aG3fS8vB1iKo" },
      { id: "bastion", name: "bastion", protocol: "ssh", host: "203.0.113.10", port: 22, username: "admin", description: "Point d'entrée SSH", hasPassword: false, hasPrivateKey: true },
    ],
  },
  {
    id: "prod-db",
    name: "Bases de données",
    parentId: "prod",
    connections: [
      { id: "db-prod-01", name: "db-prod-01", protocol: "ssh", host: "10.0.1.30", port: 22, username: "admin", description: "PostgreSQL 17", hasPassword: false, hasPrivateKey: false, jumpId: "bastion", jumpName: "bastion" },
    ],
  },
  {
    id: "rec",
    name: "Recette",
    connections: [
      { id: "srv-app-rec", name: "SRV-APP-REC", protocol: "rdp", host: "10.10.0.15", port: 3389, username: "REC\\admin", description: "Serveur applicatif", hasPassword: true, hasPrivateKey: false },
      { id: "ilo-srv01", name: "ilo-srv01", protocol: "web", host: "https://ilo-srv01.corp.local", port: 443, username: "Administrator", description: "Console de gestion du serveur", hasPassword: true, hasPrivateKey: false },
      { id: "sw-core", name: "sw-core-01", protocol: "telnet", host: "10.10.0.2", port: 23, username: null, description: "Switch de cœur (ancien)", hasPassword: false, hasPrivateKey: false },
      { id: "console-com3", name: "console-onduleur", protocol: "serial", host: "COM3", port: 0, baud: 9600, username: null, description: "Port console de l'onduleur", hasPassword: false, hasPrivateKey: false },
      { id: "kiosk", name: "kiosk-accueil", protocol: "vnc", host: "10.10.2.40", port: 5900, username: null, description: "Borne d'accueil", hasPassword: false, hasPrivateKey: false },
    ],
  },
];

let credentials: Credential[] = [];
let history: LogEntry[] = [];
let helloEnabled = new URLSearchParams(location.search).has("hello");
let snippetFolders: SnippetFolder[] = [
  { id: "sf-sys", name: "Système" },
  { id: "sf-mysql", name: "MySQL" },
  { id: "sf-mysql-rep", name: "Réplication", parentId: "sf-mysql" },
  { id: "sf-apache", name: "Apache" },
];
let snippets: Snippet[] = [
  { id: "s1", name: "Espace disque", command: "df -h", folderId: "sf-sys" },
  { id: "s3", name: "Derniers journaux", command: "journalctl -n 50 --no-pager", folderId: "sf-sys" },
  { id: "s4", name: "Mémoire", command: "free -h", folderId: "sf-sys" },
  { id: "s5", name: "Processus MySQL", command: "mysqladmin processlist", folderId: "sf-mysql" },
  { id: "s6", name: "État de la réplication", command: "mysql -e 'SHOW REPLICA STATUS\\G'", folderId: "sf-mysql-rep" },
  { id: "s2", name: "Redémarrer Apache", command: "sudo systemctl restart apache2", folderId: "sf-apache" },
  { id: "s7", name: "Vérifier la configuration", command: "apachectl configtest", folderId: "sf-apache" },
  { id: "s8", name: "Ports en écoute", command: "ss -tulpn" },
];

/** Même règle que le cœur Rust : déplace des snippets (dans l'ordre donné) vers un dossier. */
function mockMoveSnippets(ids: string[], folderId: string | null, beforeId?: string) {
  const moved = ids.map((id) => snippets.find((s) => s.id === id)).filter((s): s is Snippet => !!s);
  snippets = snippets.filter((s) => !ids.includes(s.id));
  const inTarget = (s: Snippet) => (s.folderId ?? null) === folderId;
  let at = beforeId ? snippets.findIndex((s) => s.id === beforeId && inTarget(s)) : -1;
  if (at < 0) {
    const last = snippets.map(inTarget).lastIndexOf(true);
    at = last >= 0 ? last + 1 : snippets.length;
  }
  snippets.splice(at, 0, ...moved.map((s) => ({ ...s, folderId })));
}

const mockSessions = new Map<string, { emit: (e: SshEvent) => void; prompt: string; line: string }>();

const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 150));
const guard = () => {
  if (!unlocked) throw "Le coffre est verrouillé.";
};

let rdpFrame: ((d: ArrayBuffer) => void) | undefined;
/** Image de démonstration d'un bureau distant (dégradé), au format de drawFrame. */
function mockDesktop(w: number, h: number) {
  const buf = new ArrayBuffer(14 + w * h * 4);
  const v = new DataView(buf);
  [w, h, 1, 0, 0, w, h].forEach((n, i) => v.setUint16(i * 2, n, true));
  const px = new Uint8Array(buf, 14);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      px[i] = 0; px[i + 1] = 90 + (y * 40) / h; px[i + 2] = 160 + (x * 40) / w; px[i + 3] = 255;
    }
  return buf;
}

export const mock = {
  status: (): Promise<VaultStatus> => delay({ exists, unlocked }),
  async create(password: string) {
    if (password.length < 8) throw "Le mot de passe maître doit faire au moins 8 caractères.";
    if (await mock.isCommonPassword(password)) throw "Ce mot de passe maître est trop courant : choisissez-en un plus difficile à deviner.";
    exists = unlocked = true;
    folders = [{ id: "mine", name: "Mes connexions", connections: [] }];
  },
  /** Version simplifiée de la liste du cœur Rust, pour la démo. */
  async isCommonPassword(password: string) {
    const p = password.trim().toLowerCase();
    return /^[^a-z]*(password|azerty|qwerty|motdepasse|iloveyou|sunshine|bonjour)[^a-z]*$/.test(p) || /^(.{1,3})\1+$/.test(p) || /^\d+$/.test(p);
  },
  async unlock(password: string) {
    await delay(null);
    if (password.length < 8) throw "Mot de passe maître incorrect.";
    unlocked = true;
  },
  async lock() {
    unlocked = false;
  },
  async list() {
    guard();
    return structuredClone(folders);
  },
  async saveConnection(input: ConnectionInput) {
    guard();
    let hasPassword = false;
    let favorite = false;
    for (const f of folders) {
      const old = f.connections.find((c) => c.id === input.id);
      if (old) {
        hasPassword = old.hasPassword;
        favorite = !!old.favorite;
      }
      f.connections = f.connections.filter((c) => c.id !== input.id);
    }
    if (input.password !== undefined) hasPassword = input.password !== "";
    const c: Connection = {
      id: input.id ?? crypto.randomUUID(),
      name: input.name,
      protocol: input.protocol,
      host: input.host,
      port: input.port || DEFAULT_PORTS[input.protocol],
      username: input.username || null,
      description: input.description || null,
      hasPassword,
      hasPrivateKey: false,
      favorite,
      tunnels: input.tunnels ?? [],
      jumpId: input.jumpId ?? null,
      baud: input.baud ?? null,
      mac: input.mac?.trim().toUpperCase().replace(/-/g, ":") || null,
      jumpName: folders.flatMap((f) => f.connections).find((j) => j.id === input.jumpId)?.name ?? null,
    };
    folders.find((f) => f.id === input.folderId)?.connections.push(c);
  },
  async setFavorite(id: string, favorite: boolean) {
    guard();
    folders.forEach((f) => f.connections.forEach((c) => c.id === id && (c.favorite = favorite)));
  },
  async moveConnection(id: string, folderId: string, beforeId?: string) {
    guard();
    let moved: Connection | undefined;
    folders.forEach((f) => {
      const i = f.connections.findIndex((c) => c.id === id);
      if (i >= 0) moved = f.connections.splice(i, 1)[0];
    });
    const target = folders.find((f) => f.id === folderId);
    if (!moved || !target) return;
    const at = beforeId ? target.connections.findIndex((c) => c.id === beforeId) : -1;
    target.connections.splice(at >= 0 ? at : target.connections.length, 0, moved);
  },
  async deleteConnection(id: string) {
    guard();
    folders.forEach((f) => (f.connections = f.connections.filter((c) => c.id !== id)));
  },
  async saveFolder(id: string | null, name: string, parentId: string | null = null) {
    guard();
    if (id && parentId && isWithin(folders, parentId, id)) throw "Un dossier ne peut pas être rangé dans lui-même ni dans un de ses sous-dossiers.";
    const f = folders.find((x) => x.id === id);
    if (f) Object.assign(f, { name, parentId });
    else folders.push({ id: crypto.randomUUID(), name, parentId, connections: [] });
  },
  async moveFolder(id: string, parentId: string | null, beforeId?: string) {
    guard();
    if (parentId && isWithin(folders, parentId, id)) throw "Un dossier ne peut pas être rangé dans lui-même ni dans un de ses sous-dossiers.";
    const i = folders.findIndex((f) => f.id === id);
    if (i < 0) return;
    const [f] = folders.splice(i, 1);
    f.parentId = parentId;
    const at = beforeId ? folders.findIndex((x) => x.id === beforeId) : -1;
    folders.splice(at >= 0 ? at : folders.length, 0, f);
  },
  async deleteFolder(id: string) {
    guard();
    if (folders.find((f) => f.id === id)?.connections.length || folders.some((f) => f.parentId === id))
      throw "Videz le dossier (connexions et sous-dossiers) avant de le supprimer.";
    folders = folders.filter((f) => f.id !== id);
  },
  async exportVault(format: string, _includePasswords: boolean, filename: string) {
    guard();
    const blob = new Blob([JSON.stringify({ format: "loggedin-export (aperçu navigateur)", folders }, null, 2)], { type: "text/plain" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename.replace(/\.\w+$/, `.${format}`) });
    a.click();
    return folders.reduce((n, f) => n + f.connections.length, 0);
  },
  async importVault(): Promise<ImportReport> {
    guard();
    return { imported: 0, skipped: 0, passwordsSkipped: 0 };
  },
  // Session SSH simulée : uniquement pour l'aperçu dans un navigateur.
  async discoverScan(range: string, ports: number[]) {
    guard();
    await new Promise((r) => setTimeout(r, 600));
    const prefix = range.split("/")[0].split(".").slice(0, 3).join(".");
    const all = [
      { host: `${prefix}.10`, ports: [3389] },
      { host: `${prefix}.21`, ports: [22] },
      { host: `${prefix}.30`, ports: [22] },
      { host: `${prefix}.42`, ports: [22, 5900] },
      { host: `${prefix}.57`, ports: [3389, 5900] },
    ];
    return all.map((f) => ({ ...f, ports: f.ports.filter((p) => ports.includes(p)) })).filter((f) => f.ports.length);
  },
  async discoverAd() {
    guard();
    await new Promise((r) => setTimeout(r, 600));
    return [
      { host: "srv-ad01.corp.local", name: "SRV-AD01", ports: [3389], os: "Windows Server 2022 Standard", description: "Contrôleur de domaine" },
      { host: "srv-files.corp.local", name: "SRV-FILES", ports: [3389], os: "Windows Server 2019 Standard", description: "Serveur de fichiers" },
      { host: "srv-sql01.corp.local", name: "SRV-SQL01", ports: [3389], os: "Windows Server 2022 Datacenter", description: null },
      { host: "lnx-web02.corp.local", name: "LNX-WEB02", ports: [22], os: "Ubuntu 24.04", description: "Samba joint au domaine" },
    ];
  },
  async sshGenerateKey(comment: string) {
    guard();
    const rnd = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(51)))).slice(0, 68);
    return {
      privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n(démo)\n-----END OPENSSH PRIVATE KEY-----\n`,
      publicKey: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${rnd} ${comment}`,
      fingerprint: "SHA256:" + rnd.slice(0, 43),
    };
  },
  async sshPublicKey() {
    guard();
    return "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoDemoDemoDemoDemoDemoDemoDemoDemoDemo loggedin";
  },
  async sshOpen(connectionId: string, onEvent: (e: SshEvent) => void) {
    await delay(null);
    const c = folders.flatMap((f) => f.connections).find((x) => x.id === connectionId);
    const enc = (t: string) => btoa(unescape(encodeURIComponent(t)));
    const prompt = c?.protocol === "serial" ? "UPS> " : c?.protocol === "telnet" ? `${c.name}# ` : `\x1b[32m${c?.username ?? "admin"}@${c?.name}\x1b[0m:\x1b[34m~\x1b[0m$ `;
    const sessionId = crypto.randomUUID();
    mockSessions.set(sessionId, { emit: onEvent, prompt, line: "" });
    const tunnels = (c?.tunnels ?? []).map((t) => ({ ...t, error: null }));
    if (c?.protocol === "serial" || c?.protocol === "telnet") {
      const banner = c.protocol === "serial" ? "\r\nConsole série prête (9600 8N1)\r\n" : "\x1b[33mTelnet n'est pas chiffré : n'y tapez pas de mot de passe sensible sur un réseau non maîtrisé.\x1b[0m\r\n\r\nUser Access Verification\r\n\r\n";
      onEvent({ type: "data", data: enc(banner + prompt) });
      return { sessionId, tunnels };
    }
    onEvent({ type: "data", data: enc(`Linux ${c?.name} 6.8.0-49-generic x86_64\r\n\r\nLast login: Tue Dec  8 09:41:02 2026 from 10.0.0.5\r\n` + prompt) });
    return { sessionId, tunnels };
  },
  async sshWrite(id: string, data: string) {
    const m = mockSessions.get(id);
    if (!m) return;
    const enc = (t: string) => btoa(unescape(encodeURIComponent(t)));
    if (data === "\r") {
      const cmd = m.line.trim();
      m.line = "";
      const out: Record<string, string> = {
        "uptime": " 10:21:44 up 12 days,  3:07,  1 user,  load average: 0.08, 0.05, 0.01",
        "df -h /": "Filesystem      Size  Used Avail Use% Mounted on\r\n/dev/sda1        80G   31G   46G  41% /",
        "systemctl is-active nginx": "\x1b[32mactive\x1b[0m",
      };
      m.emit({ type: "data", data: enc("\r\n" + (cmd ? (out[cmd] ?? `${cmd}: commande simulée`) + "\r\n" : "") + m.prompt) });
    } else {
      m.line += data;
      m.emit({ type: "data", data: enc(data) });
    }
  },
  async listCredentials() {
    guard();
    const all = folders.flatMap((f) => f.connections);
    return credentials.map((k) => ({ ...k, usedBy: all.filter((c) => c.credentialId === k.id).length }));
  },
  async saveCredential(input: CredentialInput) {
    guard();
    if (!input.name.trim()) throw "Donnez un nom à ces identifiants.";
    const old = credentials.find((k) => k.id === input.id);
    const k: Credential = {
      id: input.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      username: input.username || null,
      hasPassword: input.password === undefined ? !!old?.hasPassword : input.password !== "",
      hasPrivateKey: input.privateKey === undefined ? !!old?.hasPrivateKey : input.privateKey !== "",
      usedBy: 0,
    };
    credentials = [...credentials.filter((x) => x.id !== k.id), k].sort((a, b) => a.name.localeCompare(b.name));
  },
  async deleteCredential(id: string) {
    guard();
    credentials = credentials.filter((k) => k.id !== id);
  },
  async sftpList(path?: string): Promise<SftpListing> {
    await delay(null);
    const p = path ?? "/home/admin";
    const t = 1796000000;
    if (p === "/home/admin")
      return {
        path: p,
        entries: [
          { name: "backups", path: p + "/backups", isDir: true, isLink: false, size: 4096, modified: t },
          { name: "www", path: p + "/www", isDir: true, isLink: false, size: 4096, modified: t - 86400 },
          { name: ".bashrc", path: p + "/.bashrc", isDir: false, isLink: false, size: 3771, modified: t - 900000 },
          { name: "deploy.sh", path: p + "/deploy.sh", isDir: false, isLink: false, size: 1284, modified: t - 7200 },
          { name: "nginx.conf", path: p + "/nginx.conf", isDir: false, isLink: false, size: 2410, modified: t - 3600 },
          { name: "rapport-2026-12.pdf", path: p + "/rapport-2026-12.pdf", isDir: false, isLink: false, size: 1843200, modified: t },
        ],
      };
    return { path: p, entries: [] };
  },
  sftpDelay: <T,>(v: T) => delay(v),
  // Bureau simulé pour l'aperçu navigateur.
  async rdpOpen(width: number, height: number, onFrame: (d: ArrayBuffer) => void, onEvent: (e: { type: "connected"; width: number; height: number }) => void) {
    await delay(null);
    const w = Math.max(640, Math.floor(width / 4) * 4), h = Math.max(480, height);
    onEvent({ type: "connected", width: w, height: h });
    rdpFrame = onFrame;
    onFrame(mockDesktop(w, h));
    return "mock-rdp";
  },
  /** Démo : le bureau suit la taille de l'onglet, comme un serveur qui redimensionne. */
  rdpResize(width: number, height: number) {
    rdpFrame?.(mockDesktop(Math.max(200, width & ~1), Math.max(200, height)));
    return Promise.resolve();
  },
  helloStatus: () => {
    const portable = new URLSearchParams(location.search).has("portable");
    return delay({ available: !portable, enabled: helloEnabled && !portable, portable });
  },
  async helloSet(on: boolean) {
    await delay(null);
    helloEnabled = on;
  },
  async listHistory(): Promise<LogEntry[]> {
    guard();
    const now = Math.floor(Date.now() / 1000);
    const all = folders.flatMap((f) => f.connections);
    if (history.length === 0)
      all.forEach((c, i) =>
        history.push(
          { at: now - 7200 + i * 600, connectionId: c.id, name: c.name, protocol: c.protocol, host: c.host, port: c.port, username: c.username ?? null, event: "opened", detail: null },
          { at: now - 6000 + i * 600, connectionId: c.id, name: c.name, protocol: c.protocol, host: c.host, port: c.port, username: c.username ?? null, event: i % 3 === 2 ? "failed" : "closed", detail: i % 3 === 2 ? "Délai de connexion dépassé" : null },
        ),
      );
    return [...history].sort((a, b) => b.at - a.at);
  },
  async clearHistory() {
    history = [];
  },
  async listSnippets() {
    guard();
    return structuredClone(snippets);
  },
  async listSnippetFolders() {
    guard();
    return structuredClone(snippetFolders);
  },
  async saveSnippet(id: string | undefined, name: string, command: string, folderId?: string | null) {
    guard();
    const old = snippets.find((x) => x.id === id);
    const target = folderId ?? null;
    if (old) {
      Object.assign(old, { name, command });
      if ((old.folderId ?? null) !== target) mockMoveSnippets([old.id], target);
    } else {
      const s = { id: crypto.randomUUID(), name, command, folderId: target };
      snippets.push(s);
      mockMoveSnippets([s.id], target);
    }
  },
  async deleteSnippet(id: string) {
    snippets = snippets.filter((x) => x.id !== id);
  },
  async deleteSnippets(ids: string[]) {
    snippets = snippets.filter((x) => !ids.includes(x.id));
  },
  async moveSnippets(ids: string[], folderId: string | null, beforeId?: string) {
    mockMoveSnippets(ids, folderId, beforeId);
  },
  async saveSnippetFolder(id: string | undefined, name: string, parentId?: string | null) {
    const old = snippetFolders.find((f) => f.id === id);
    if (old) {
      old.name = name.trim();
      return old.id;
    }
    const f = { id: crypto.randomUUID(), name: name.trim(), parentId: parentId ?? null };
    snippetFolders.push(f);
    return f.id;
  },
  async moveSnippetFolder(id: string, parentId: string | null, beforeId?: string) {
    const f = snippetFolders.find((x) => x.id === id);
    if (!f) return;
    if (parentId && isWithin(snippetFolders, parentId, id)) throw "Un dossier ne peut pas aller dans lui-même ou dans un de ses sous-dossiers.";
    snippetFolders = snippetFolders.filter((x) => x.id !== id);
    const at = beforeId ? snippetFolders.findIndex((x) => x.id === beforeId) : -1;
    snippetFolders.splice(at < 0 ? snippetFolders.length : at, 0, { ...f, parentId });
  },
  async deleteSnippetFolder(id: string, withSnippets: boolean) {
    const parent = snippetFolders.find((f) => f.id === id)?.parentId ?? null;
    if (withSnippets) {
      const gone = new Set(snippetFolders.filter((f) => isWithin(snippetFolders, f.id, id)).map((f) => f.id));
      snippets = snippets.filter((s) => !(s.folderId && gone.has(s.folderId)));
      snippetFolders = snippetFolders.filter((f) => !gone.has(f.id));
    } else {
      snippets = snippets.map((s) => (s.folderId === id ? { ...s, folderId: parent } : s));
      snippetFolders = snippetFolders.filter((f) => f.id !== id).map((f) => (f.parentId === id ? { ...f, parentId: parent } : f));
    }
  },
  async checkHosts() {
    await delay(null);
    return Object.fromEntries(folders.flatMap((f) => f.connections).filter((c) => c.protocol !== "serial").map((c, i) => [c.id, i % 4 === 3 ? null : 2 + i * 3]));
  },
  async rdpLaunch() {
    await delay(null);
  },
  async vncOpen(): Promise<{ url: string }> {
    await delay(null);
    throw "Aperçu navigateur : la visionneuse VNC ne fonctionne que dans l'application.";
  },
};
