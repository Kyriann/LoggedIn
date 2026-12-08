import { useState } from "react";
import type { Connection } from "../types";

interface Props {
  connection: Connection;
  folderName?: string;
  onEdit: () => void;
  onDelete: () => void;
}

export function InfoPanel({ connection, folderName, onEdit, onDelete }: Props) {
  const [confirming, setConfirming] = useState(false);
  const rows: [string, string][] = [
    ["Protocole", connection.protocol.toUpperCase()],
    ["Hôte", `${connection.host}:${connection.port}`],
    ["Utilisateur", connection.username || "—"],
    ["Mot de passe", connection.hasPassword ? "•••••• (dans le coffre)" : "—"],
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
      <div className="actions">
        <button className="secondary" onClick={onEdit}>✎ Modifier</button>
        <button
          className={confirming ? "danger" : "secondary"}
          onClick={() => (confirming ? onDelete() : setConfirming(true))}
          onMouseLeave={() => setConfirming(false)}
        >
          {confirming ? "Confirmer ?" : "🗑 Supprimer"}
        </button>
      </div>
    </aside>
  );
}
