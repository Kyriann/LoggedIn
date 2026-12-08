import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Connection } from "../types";

interface Props {
  connection: Connection;
  folderName?: string;
  onEdit: () => void;
  onDelete: () => void;
  onForgetFingerprint: () => void;
}

export function InfoPanel({ connection, folderName, onEdit, onDelete, onForgetFingerprint }: Props) {
  const [confirming, setConfirming] = useState(false);
  const rows: [string, string][] = [
    ["Protocole", connection.protocol.toUpperCase()],
    ["Hôte", `${connection.host}:${connection.port}`],
    ...(connection.credentialName ? [["Identifiants", connection.credentialName] as [string, string]] : []),
    ["Utilisateur", connection.username || "—"],
    ["Mot de passe", connection.hasPassword ? "•••••• (dans le coffre)" : "—"],
    ...(connection.protocol === "ssh" ? [["Clé privée", connection.hasPrivateKey ? "Dans le coffre" : "—"] as [string, string]] : []),
    ...(connection.tunnels?.length
      ? [["Tunnels", connection.tunnels.map((t) => `${t.localPort} → ${t.remoteHost}:${t.remotePort}`).join("\n")] as [string, string]]
      : []),
    ["Dossier", folderName ?? "—"],
  ];
  return (
    <aside className="info">
      <h3>{connection.name}</h3>
      <p className="muted">{connection.description || "Pas de description"}</p>
      {rows.map(([k, v]) => (
        <div className="kv" key={k}>
          <span>{k}</span>
          <span>{v}</span>
        </div>
      ))}
      {connection.protocol !== "vnc" && (
        <div className="fingerprint">
          <span className="muted">{connection.protocol === "rdp" ? "Empreinte du certificat" : "Empreinte du serveur"}</span>
          {connection.fingerprint ? (
            <>
              <code>{connection.fingerprint}</code>
              <button className="link" onClick={onForgetFingerprint}>Oublier (serveur réinstallé)</button>
            </>
          ) : (
            <span className="muted small">Sera mémorisée à la première connexion.</span>
          )}
        </div>
      )}
      <div className="actions">
        <button className="secondary" onClick={onEdit}><Pencil size={14} /> Modifier</button>
        <button
          className={confirming ? "danger" : "secondary"}
          onClick={() => (confirming ? onDelete() : setConfirming(true))}
          onMouseLeave={() => setConfirming(false)}
        >
          {confirming ? "Confirmer ?" : <><Trash2 size={14} /> Supprimer</>}
        </button>
      </div>
    </aside>
  );
}
