import { broadcast } from "../broadcast";
import { FileUp, FolderOpen, Plus, SquareCode } from "lucide-react";
import { Logo } from "./Logo";
import { ExternalLink, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
import { setRdpControls } from "../rdpControls";

interface Props {
  connection: Connection;
  /** Identifiant de l'onglet (une 2e session vers la même machine a le sien). */
  tabId?: string;
  /** Nom affiché (avec son numéro pour une 2e session). */
  label?: string;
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
  /**
   * Emplacement des boutons Snippets et Fichiers dans la barre des onglets, à côté de la capture
   * d'écran ; donné seulement à la session concernée (onglet actif ou volet ayant le focus).
   */
  toolsTarget?: HTMLElement | null;
}

/** Contenu d'un onglet : carte de connexion, puis terminal / visionneuse. */
export function SessionView({ connection, tabId = connection.id, label = connection.name, active, startSignal, settings, onStatus, onConnected, onManageSnippets, snippetsVersion, pane, focused = true, onFocusPane, covered = false, toolsTarget }: Props) {
  // `run` change à chaque (re)connexion pour recréer la session.
  const [run, setRun] = useState(0);
  const [status, setStatus] = useState<SessionStatus | "idle">("idle");
  const [message, setMessage] = useState<string>();
  const [rdpBusy, setRdpBusy] = useState(false);
  const [sshSession, setSshSession] = useState<string>();
  const [showFiles, setShowFiles] = useState(false);
  const [rdpCtl, setRdpCtl] = useState<{ ctrlAltDel: () => void }>();
  // Bandeau d'erreur fermé par l'utilisateur (réaffiché au prochain changement d'état).
  const [bannerHidden, setBannerHidden] = useState(false);

  const update = (s: SessionStatus | "idle", msg?: string) => {
    setStatus(s);
    setMessage(msg);
    setBannerHidden(false);
    onStatus(s);
    if (s === "connected") onConnected();
  };

  const launchExternal = async () => {
      // Session intégrée déjà connectée : mstsc s'ouvre en plus, sans toucher à l'onglet
      // (sinon ses boutons du panneau d'informations disparaissent).
      const embeddedLive = status === "connected";
      setRdpBusy(true);
      try {
        await api.rdpLaunch(connection.id);
        if (!embeddedLive) update("idle", tr("Bureau à distance ouvert dans une fenêtre séparée."));
      } catch (e) {
        setRdpBusy(false);
        // Affichée par le panneau d'informations, sans couper la session intégrée.
        if (embeddedLive) throw e;
        update("error", errorMessage(e));
        return;
      }
      setRdpBusy(false);
  };

  /**
   * Erreur du client intégré : on l'affiche, sans ouvrir le client Windows tout seul.
   * Le bouton « Client Windows » du bandeau reste disponible.
   */
  const onRdpStatus = (s: SessionStatus, msg?: string) => update(s, msg);

  const start = () => {
    if (connection.protocol === "rdp" && settings.rdpMode === "external") return launchExternal();
    setRun((r) => r + 1);
  };

  const live = run > 0;

  // Ctrl+Alt+Suppr et « Client Windows » sont dans le panneau d'informations.
  const externalRef = useRef(launchExternal);
  externalRef.current = launchExternal;
  useEffect(() => {
    if (!rdpCtl || status !== "connected") return;
    setRdpControls(connection.id, { ctrlAltDel: rdpCtl.ctrlAltDel, openExternal: () => externalRef.current() });
    return () => setRdpControls(connection.id, undefined);
  }, [rdpCtl, status, connection.id]);

  // Connexion demandée depuis l'arbre ou la connexion rapide.
  const handled = useRef(0);
  useEffect(() => {
    if (startSignal === handled.current) return;
    handled.current = startSignal;
    if (!live || status === "closed" || status === "error") start();
  });
  // Boutons Snippets et Fichiers : toujours affichés, grisés (avec la raison) quand ils ne s'appliquent pas.
  const isTerminal = connection.protocol === "ssh" || connection.protocol === "telnet" || connection.protocol === "serial";
  const terminalReady = live && isTerminal && !!sshSession;
  const filesReady = terminalReady && connection.protocol === "ssh";
  const snippetsOff = isTerminal
    ? tr("Snippets disponibles une fois la session connectée")
    : tr("Snippets disponibles seulement dans les terminaux (SSH, Telnet, série)");
  const filesOff = connection.protocol === "ssh"
    ? tr("Fichiers disponibles une fois la session connectée")
    : tr("Fichiers (SFTP) disponibles seulement dans les sessions SSH");
  // Après un snippet, le focus revient dans le terminal de cette session (pas besoin de recliquer).
  const sectionRef = useRef<HTMLElement>(null);
  const focusTerminal = () =>
    setTimeout(() => sectionRef.current?.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea")?.focus(), 0);
  return (
    <section
      ref={sectionRef}
      className={`session${pane ? ` pane pane-${pane}${focused ? " focused" : ""}` : ""}`}
      style={{ display: active ? undefined : "none" }}
      onMouseDownCapture={onFocusPane}
    >
      {pane && <div className="pane-label">{label}</div>}
      {toolsTarget &&
        createPortal(
          <>
            {terminalReady ? (
              <SnippetsMenu
                onSend={(text) => {
                  broadcast.send(sshSession!, text);
                  focusTerminal();
                }}
                onManage={onManageSnippets}
                version={snippetsVersion}
              />
            ) : (
              <span className="snippets" data-tour="snippets">
                <button className="info-toggle tool-toggle" disabled title={snippetsOff} aria-label="Snippets">
                  <SquareCode size={16} />
                </button>
              </span>
            )}
            <button
              data-tour="files"
              className={`info-toggle tool-toggle${filesReady && showFiles ? " on" : ""}`}
              disabled={!filesReady}
              title={!filesReady ? filesOff : showFiles ? tr("Fermer le panneau des fichiers") : tr("Parcourir les fichiers du serveur (SFTP)")}
              aria-label={tr("Fichiers")}
              aria-pressed={filesReady ? showFiles : undefined}
              onClick={() => setShowFiles((v) => !v)}
            >
              <FolderOpen size={16} />
            </button>
          </>,
          toolsTarget,
        )}
      {live && (connection.protocol === "ssh" || connection.protocol === "telnet" || connection.protocol === "serial") && (
        <div className="ssh-split">
          <Terminal key={run} connectionId={connection.id} tabId={tabId} protocol={connection.protocol} active={active} settings={settings} onStatus={update} onSession={setSshSession} />
          {sshSession && showFiles && <SftpPanel key={sshSession} sessionId={sshSession} onClose={() => setShowFiles(false)} />}
        </div>
      )}
      {live && connection.protocol === "rdp" && (
        <>
          <RdpView key={run} connectionId={connection.id} clipboard={settings.rdp.clipboard} redirect={{ audio: settings.rdp.audio === "local", drives: settings.rdp.drives, printers: settings.rdp.printers, wallpaper: settings.rdp.wallpaper }} active={active} onStatus={onRdpStatus} onReady={setRdpCtl} />
        </>
      )}
      {live && connection.protocol === "web" && <WebConsole key={run} connection={connection} active={active} covered={covered} onStatus={update} />}
      {live && connection.protocol === "vnc" && <VncView key={run} connectionId={connection.id} settings={settings} onStatus={update} />}

      {live && (status === "closed" || status === "error") && !bannerHidden && (
        <div className="session-banner">
          <span>{message ?? tr("Session terminée.")}</span>
          <button className="primary" onClick={start}>{tr("Reconnecter")}</button>
          {connection.protocol === "rdp" && (
            <button className="secondary" onClick={launchExternal}><ExternalLink size={13} /> {tr("Client Windows")}</button>
          )}
          <button className="banner-close" title={tr("Fermer")} aria-label={tr("Fermer")} onClick={() => setBannerHidden(true)}><X size={15} /></button>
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
            ? tr("Ajoutez votre première connexion ou importez un fichier JSON, CSV, mRemoteNG ou RDCMan.")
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
