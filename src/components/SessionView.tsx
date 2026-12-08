import type { Connection } from "../types";
import { ProtocolBadge } from "./ProtocolBadge";

const hints: Record<Connection["protocol"], string> = {
  ssh: "Le terminal SSH intégré arrive dans la prochaine étape.",
  rdp: "Le bureau à distance s'ouvrira d'abord via le client Windows (mstsc), puis directement dans l'onglet.",
  vnc: "Le client VNC intégré est prévu après SSH et RDP.",
};

export function SessionView({ connection }: { connection: Connection }) {
  return (
    <section className="session">
      <div className="session-card">
        <ProtocolBadge protocol={connection.protocol} />
        <h2>{connection.name}</h2>
        <p className="muted">
          {connection.username ? `${connection.username}@` : ""}
          {connection.host}:{connection.port}
        </p>
        <button className="primary">Se connecter</button>
        <p className="hint">{hints[connection.protocol]}</p>
      </div>
    </section>
  );
}

export function EmptyState({ empty, onAdd, onImport }: { empty: boolean; onAdd: () => void; onImport: () => void }) {
  return (
    <section className="session">
      <div className="session-card">
        <div className="logo-big">L</div>
        <h2>{empty ? "Votre coffre est prêt" : "Bienvenue dans LoggedIn"}</h2>
        <p className="muted">
          {empty
            ? "Ajoutez votre première connexion ou importez un fichier JSON / CSV (mRemoteNG compris)."
            : "Choisissez une connexion à gauche ou ouvrez la connexion rapide."}
        </p>
        {empty ? (
          <div className="row">
            <button className="primary" onClick={onAdd}>＋ Nouvelle connexion</button>
            <button className="secondary" onClick={onImport}>📥 Importer</button>
          </div>
        ) : (
          <p className="hint"><kbd>Ctrl</kbd> + <kbd>K</kbd> pour chercher et se connecter</p>
        )}
      </div>
    </section>
  );
}
