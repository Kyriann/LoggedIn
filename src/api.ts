import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Folder } from "./types";

/** Données de démo utilisées quand l'interface tourne dans un simple navigateur. */
const demo: Folder[] = [
  {
    id: "prod",
    name: "Production",
    connections: [
      { id: "srv-ad01", name: "SRV-AD01", protocol: "rdp", host: "10.0.0.10", port: 3389, username: "CORP\\admin", description: "Contrôleur de domaine" },
      { id: "web-prod-01", name: "web-prod-01", protocol: "ssh", host: "10.0.1.21", port: 22, username: "admin", description: "Serveur web Nginx" },
      { id: "db-prod-01", name: "db-prod-01", protocol: "ssh", host: "10.0.1.30", port: 22, username: "admin", description: "PostgreSQL 17" },
    ],
  },
  {
    id: "rec",
    name: "Recette",
    connections: [
      { id: "srv-app-rec", name: "SRV-APP-REC", protocol: "rdp", host: "10.10.0.15", port: 3389, username: "REC\\admin", description: "Serveur applicatif" },
      { id: "kiosk", name: "kiosk-accueil", protocol: "vnc", host: "10.10.2.40", port: 5900, username: null, description: "Borne d'accueil" },
    ],
  },
];

export async function listConnections(): Promise<Folder[]> {
  if (isTauri()) return invoke<Folder[]>("list_connections");
  return demo;
}
