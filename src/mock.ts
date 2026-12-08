// Données de démonstration pour l'aperçu dans un navigateur (sans Tauri).
import type { Connection, ConnectionInput, Folder, ImportReport, VaultStatus } from "./types";
import { DEFAULT_PORTS } from "./types";

let unlocked = false;
let exists = new URLSearchParams(location.search).get("vault") !== "new";
let folders: Folder[] = [
  {
    id: "prod",
    name: "Production",
    connections: [
      { id: "srv-ad01", name: "SRV-AD01", protocol: "rdp", host: "10.0.0.10", port: 3389, username: "CORP\\admin", description: "Contrôleur de domaine", hasPassword: true },
      { id: "web-prod-01", name: "web-prod-01", protocol: "ssh", host: "10.0.1.21", port: 22, username: "admin", description: "Serveur web Nginx", hasPassword: true },
      { id: "db-prod-01", name: "db-prod-01", protocol: "ssh", host: "10.0.1.30", port: 22, username: "admin", description: "PostgreSQL 17", hasPassword: false },
    ],
  },
  {
    id: "rec",
    name: "Recette",
    connections: [
      { id: "srv-app-rec", name: "SRV-APP-REC", protocol: "rdp", host: "10.10.0.15", port: 3389, username: "REC\\admin", description: "Serveur applicatif", hasPassword: true },
      { id: "kiosk", name: "kiosk-accueil", protocol: "vnc", host: "10.10.2.40", port: 5900, username: null, description: "Borne d'accueil", hasPassword: false },
    ],
  },
];

const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 150));
const guard = () => {
  if (!unlocked) throw "Le coffre est verrouillé.";
};

export const mock = {
  status: (): Promise<VaultStatus> => delay({ exists, unlocked }),
  async create(password: string) {
    if (password.length < 8) throw "Le mot de passe maître doit faire au moins 8 caractères.";
    exists = unlocked = true;
    folders = [{ id: "mine", name: "Mes connexions", connections: [] }];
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
    for (const f of folders) {
      const old = f.connections.find((c) => c.id === input.id);
      if (old) hasPassword = old.hasPassword;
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
    };
    folders.find((f) => f.id === input.folderId)?.connections.push(c);
  },
  async deleteConnection(id: string) {
    guard();
    folders.forEach((f) => (f.connections = f.connections.filter((c) => c.id !== id)));
  },
  async saveFolder(id: string | null, name: string) {
    guard();
    const f = folders.find((x) => x.id === id);
    if (f) f.name = name;
    else folders.push({ id: crypto.randomUUID(), name, connections: [] });
  },
  async deleteFolder(id: string) {
    guard();
    if (folders.find((f) => f.id === id)?.connections.length) throw "Videz le dossier avant de le supprimer.";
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
    return { imported: 0, skipped: 0 };
  },
};
