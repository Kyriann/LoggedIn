import type { Connection } from "../types";

export function InfoPanel({ connection }: { connection: Connection }) {
  const rows: [string, string][] = [
    ["Protocole", connection.protocol.toUpperCase()],
    ["Hôte", `${connection.host}:${connection.port}`],
    ["Utilisateur", connection.username ?? "—"],
  ];
  return (
    <aside className="info">
      <h3>{connection.name}</h3>
      <p className="muted">{connection.description}</p>
      {rows.map(([k, v]) => (
        <div className="kv" key={k}>
          <span>{k}</span>
          <span>{v}</span>
        </div>
      ))}
      <div className="vault-note">🔒 Les mots de passe seront stockés dans un coffre chiffré (mot de passe maître), jamais en clair.</div>
    </aside>
  );
}
