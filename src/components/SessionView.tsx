import { broadcast } from "../broadcast";
import { FileUp, FolderOpen, Plus } from "lucide-react";
import { Logo } from "./Logo";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api";
import type { Connection, Settings } from "../types";
import { ProtocolBadge } from "./ProtocolBadge";
import { Terminal, type SessionStatus } from "./Terminal";
import { VncView } from "./VncView";
import { WebConsole, webUrl } from "./WebConsole";
import { SftpPanel } from "./SftpPanel";
import { RdpView } from "./RdpView";
import { SnippetsMenu } from "./SnippetsMenu";
import { tr } from "../i18n";

interface Props {
  connection: Connection;
  active: boolean;
  /** S'incrémente à chaque demande de connexion (double-clic, Ctrl+K). */
  startSignal: number;
  settings: Settings;
  onStatus: (s: SessionStatus | "idle") => void;
  /** Appelé une fois connecté (l'empreinte SSH a pu être mémorisée). */
  onConnected: () => void;
  onManageSnippets: () => void;
  snippetsVersion: number;
  /** Vue partagée : volet principal ou secondaire. */
  pane?: "main" | "split";
  focused?: boolean;
  onFocusPane?: () => void;
  /** Une fenêtre de dialogue recouvre l'onglet (les vues web natives s'effacent). */
  covered?: boolean;
}

/** Contenu d'un onglet : carte de connexion, puis terminal / visionneuse. */
export function SessionView({ connection, active, startSignal, settings, onStatus, onConnected, onManageSnippets, snippetsVersion, pane, focused = true, onFocusPane, covered = false }: Props) {
  // `run` change à chaque (re)connexion pour recréer la session.
  const [run, setRun] = useState(0);
  const [status, setStatus] = useState<SessionStatus | "idle">("idle");
  const [message, setMessage] = useState<string>();
  const [rdpBusy, setRdpBusy] = useState(false);
  const [sshSession, setSshSession] = useState<string>();
  const [showFiles, setShowFiles] = useState(false);
  const [rdpCtl, setRdpCtl] = useState<{ ctrlAltDel: () => void }>();

  const update = (s: SessionStatus | "idle", msg?: string) => {
    setStatus(s);
    setMessage(msg);
    onStatus(s);
    if (s === "connected") onConnected();
  };

  const launchExternal = async () => {
      setRdpBusy(true);
      try {
        await api.rdpLaunch(connection.id);
        update("idle", tr("Bureau à distance ouvert dans une fenêtre séparée."));
      } catch (e) {
        update("error", errorMessage(e));
      }
      setRdpBusy(false);
  };

  /**
   * Le client intégré n'a pas pu se connecter (vieux serveur, authentification
   * refusée…) : on bascule seul sur le client Bureau à distance de Windows.
   * Jamais quand le certificat a changé, qui doit rester une alerte.
   */
  const onRdpStatus = (s: SessionStatus, msg?: string) => {
    const fallback = s === "error" && msg && !msg.includes("certificat du serveur a changé") && /^(TLS|Négociation RDP|Authentification refusée|Connexion RDP)/.test(msg);
    if (!fallback) return update(s, msg);
    update("error", tr("Le client intégré n'a pas pu se connecter ({msg}). Ouverture dans le client Bureau à distance de Windows…", { msg }));
    api
      .rdpLaunch(connection.id)
      .then(() => update("closed", tr("Ouvert dans le client Bureau à distance de Windows, car le client intégré n'a pas pu se connecter : {msg}", { msg })))
      .catch((e) => update("error", `${msg} · ${errorMessage(e)}`));
  };

  const start = () => {
    if (connection.protocol === "rdp" && settings.rdpMode === "external") return launchExternal();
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
    <section
      className={`session${pane ? ` pane pane-${pane}${focused ? " focused" : ""}` : ""}`}
      style={{ display: active ? undefined : "none" }}
      onMouseDownCapture={onFocusPane}
    >
      {pane && <div className="pane-label">{connection.name}</div>}
      {live && (connection.protocol === "ssh" || connection.protocol === "telnet" || connection.protocol === "serial") && (
        <div className="ssh-split">
          <Terminal key={run} connectionId={connection.id} protocol={connection.protocol} active={active} settings={settings} onStatus={update} onSession={setSshSession} />
          {sshSession && (
            <div className="session-tools" style={showFiles ? { right: 398 } : undefined}>
              <SnippetsMenu onSend={(text) => broadcast.send(sshSession, text)} onManage={onManageSnippets} version={snippetsVersion} />
              {!showFiles && connection.protocol === "ssh" && (
                <button className="files-toggle static" title={tr("Parcourir les fichiers du serveur (SFTP)")} onClick={() => setShowFiles(true)}>
                  <FolderOpen size={14} /> {tr("Fichiers")}
                </button>
              )}
            </div>
          )}
          {sshSession && showFiles && <SftpPanel key={sshSession} sessionId={sshSession} onClose={() => setShowFiles(false)} />}
        </div>
      )}
      {live && connection.protocol === "rdp" && (
        <>
          <RdpView key={run} connectionId={connection.id} clipboard={settings.rdp.clipboard} active={active} onStatus={onRdpStatus} onReady={setRdpCtl} />
          {rdpCtl && status === "connected" && (
            <div className="rdp-tools">
              <button title={tr("Envoyer Ctrl+Alt+Suppr au serveur")} onClick={rdpCtl.ctrlAltDel}>{tr("Ctrl+Alt+Suppr")}</button>
              <button title={tr("Ouvrir aussi dans le client Bureau à distance de Windows")} onClick={launchExternal}>
                <ExternalLink size={13} /> {tr("Client Windows")}
              </button>
            </div>
          )}
        </>
      )}
      {live && connection.protocol === "web" && <WebConsole key={run} connection={connection} active={active} covered={covered} onStatus={update} />}
      {live && connection.protocol === "vnc" && <VncView key={run} connectionId={connection.id} settings={settings} onStatus={update} />}

      {live && (status === "closed" || status === "error") && (
        <div className="session-banner">
          <span>{message ?? tr("Session terminée.")}</span>
          <button className="primary" onClick={start}>{tr("Reconnecter")}</button>
          {connection.protocol === "rdp" && (
            <button className="secondary" onClick={launchExternal}><ExternalLink size={13} /> {tr("Client Windows")}</button>
          )}
        </div>
      )}
      {live && status === "connecting" && !["ssh", "telnet", "serial"].includes(connection.protocol) && (
        <div className="session-banner">{tr("Connexion {p}…", { p: connection.protocol.toUpperCase() })}</div>
      )}

      {!live && (
        <div className="session-card">
          <ProtocolBadge protocol={connection.protocol} />
          <h2>{connection.name}</h2>
          <p className="muted">
            {connection.protocol === "web" ? webUrl(connection) : connection.protocol === "serial" ? `${connection.host} · ${connection.baud ?? 9600} ${tr("bauds")}` : `${connection.username ? `${connection.username}@` : ""}${connection.host}:${connection.port}`}
          </p>
          <button className="primary" onClick={start} disabled={rdpBusy} autoFocus>
            {rdpBusy ? tr("Ouverture…") : tr("Se connecter")}
          </button>
          {connection.protocol === "rdp" && (
            <button className="link" onClick={settings.rdpMode === "external" ? () => setRun((r) => r + 1) : launchExternal} disabled={rdpBusy}>
              {settings.rdpMode === "external" ? tr("Afficher plutôt dans l'onglet") : tr("Ouvrir plutôt dans le client Bureau à distance de Windows")}
            </button>
          )}
          {message && <p className={status === "error" ? "error" : "hint"}>{message}</p>}
          <p className="hint">
            {tr("Astuce : double-cliquez sur une connexion pour vous connecter directement.")}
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
        <h2>{empty ? tr("Votre coffre est prêt") : tr("Bienvenue dans LoggedIn")}</h2>
        <p className="muted">
          {empty
            ? tr("Ajoutez votre première connexion ou importez un fichier JSON, CSV ou confCons.xml de mRemoteNG.")
            : tr("Choisissez une connexion à gauche ou ouvrez la connexion rapide.")}
        </p>
        {empty ? (
          <div className="row">
            <button className="primary" onClick={onAdd}><Plus size={15} /> {tr("Nouvelle connexion")}</button>
            <button className="secondary" onClick={onImport}><FileUp size={15} /> {tr("Importer")}</button>
          </div>
        ) : (
          <p className="hint"><kbd>Ctrl</kbd> + <kbd>K</kbd> {tr("pour chercher et se connecter")}</p>
        )}
      </div>
    </section>
  );
}
