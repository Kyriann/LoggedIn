import { FileUp, FolderOpen, Plus } from "lucide-react";
import { Logo } from "./Logo";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api";
import type { Connection, Settings } from "../types";
import { ProtocolBadge } from "./ProtocolBadge";
import { Terminal, type SessionStatus } from "./Terminal";
import { VncView } from "./VncView";
import { SftpPanel } from "./SftpPanel";

interface Props {
  connection: Connection;
  active: boolean;
  /** S'incrémente à chaque demande de connexion (double-clic, Ctrl+K). */
  startSignal: number;
  settings: Settings;
  onStatus: (s: SessionStatus | "idle") => void;
  /** Appelé une fois connecté (l'empreinte SSH a pu être mémorisée). */
  onConnected: () => void;
}

/** Contenu d'un onglet : carte de connexion, puis terminal / visionneuse. */
export function SessionView({ connection, active, startSignal, settings, onStatus, onConnected }: Props) {
  // `run` change à chaque (re)connexion pour recréer la session.
  const [run, setRun] = useState(0);
  const [status, setStatus] = useState<SessionStatus | "idle">("idle");
  const [message, setMessage] = useState<string>();
  const [rdpBusy, setRdpBusy] = useState(false);
  const [sshSession, setSshSession] = useState<string>();
  const [showFiles, setShowFiles] = useState(false);

  const update = (s: SessionStatus | "idle", msg?: string) => {
    setStatus(s);
    setMessage(msg);
    onStatus(s);
    if (s === "connected") onConnected();
  };

  const start = async () => {
    if (connection.protocol === "rdp") {
      setRdpBusy(true);
      try {
        await api.rdpLaunch(connection.id);
        update("idle", "Bureau à distance ouvert dans une fenêtre séparée.");
      } catch (e) {
        update("error", errorMessage(e));
      }
      setRdpBusy(false);
      return;
    }
    setRun((r) => r + 1);
  };

  const live = run > 0;

  // Connexion demandée depuis l'arbre ou la connexion rapide.
  const handled = useRef(0);
  useEffect(() => {
    if (startSignal === handled.current) return;
    handled.current = startSignal;
    if (!live || status === "closed" || status === "error") start();
  });
  return (
    <section className="session" style={{ display: active ? undefined : "none" }}>
      {live && connection.protocol === "ssh" && (
        <div className="ssh-split">
          <Terminal key={run} connectionId={connection.id} active={active} settings={settings} onStatus={update} onSession={setSshSession} />
          {sshSession && !showFiles && (
            <button className="files-toggle" title="Parcourir les fichiers du serveur (SFTP)" onClick={() => setShowFiles(true)}>
              <FolderOpen size={14} /> Fichiers
            </button>
          )}
          {sshSession && showFiles && <SftpPanel key={sshSession} sessionId={sshSession} onClose={() => setShowFiles(false)} />}
        </div>
      )}
      {live && connection.protocol === "vnc" && <VncView key={run} connectionId={connection.id} settings={settings} onStatus={update} />}

      {live && (status === "closed" || status === "error") && (
        <div className="session-banner">
          <span>{message ?? "Session terminée."}</span>
          <button className="primary" onClick={start}>Reconnecter</button>
        </div>
      )}
      {live && status === "connecting" && connection.protocol === "vnc" && <div className="session-banner">Connexion VNC…</div>}

      {!live && (
        <div className="session-card">
          <ProtocolBadge protocol={connection.protocol} />
          <h2>{connection.name}</h2>
          <p className="muted">
            {connection.username ? `${connection.username}@` : ""}
            {connection.host}:{connection.port}
          </p>
          <button className="primary" onClick={start} disabled={rdpBusy} autoFocus>
            {connection.protocol === "rdp" ? (rdpBusy ? "Ouverture…" : "Ouvrir le bureau à distance") : "Se connecter"}
          </button>
          {message && <p className={status === "error" ? "error" : "hint"}>{message}</p>}
          <p className="hint">
            {connection.protocol === "rdp"
              ? "S'ouvre dans le client Bureau à distance de Windows, avec les identifiants du coffre."
              : "Astuce : double-cliquez sur une connexion pour vous connecter directement."}
          </p>
        </div>
      )}
    </section>
  );
}

export function EmptyState({ empty, onAdd, onImport }: { empty: boolean; onAdd: () => void; onImport: () => void }) {
  return (
    <section className="session">
      <div className="session-card">
        <Logo size={56} />
        <h2>{empty ? "Votre coffre est prêt" : "Bienvenue dans LoggedIn"}</h2>
        <p className="muted">
          {empty
            ? "Ajoutez votre première connexion ou importez un fichier JSON, CSV ou confCons.xml de mRemoteNG."
            : "Choisissez une connexion à gauche ou ouvrez la connexion rapide."}
        </p>
        {empty ? (
          <div className="row">
            <button className="primary" onClick={onAdd}><Plus size={15} /> Nouvelle connexion</button>
            <button className="secondary" onClick={onImport}><FileUp size={15} /> Importer</button>
          </div>
        ) : (
          <p className="hint"><kbd>Ctrl</kbd> + <kbd>K</kbd> pour chercher et se connecter</p>
        )}
      </div>
    </section>
  );
}
