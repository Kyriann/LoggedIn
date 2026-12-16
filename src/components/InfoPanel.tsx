import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, Keyboard, Pencil, Play, Power, Trash2 } from "lucide-react";
import { api, errorMessage } from "../api";
import { useState } from "react";
import type { Connection } from "../types";
import { tr } from "../i18n";
import { webUrl } from "./WebConsole";
import { ProtocolBadge, ProtocolIcon, protocolLabel } from "./ProtocolBadge";
import { useRdpControls } from "../rdpControls";
import { INFO_PANEL } from "../panelWidth";
import { PanelResizer } from "./PanelResizer";

interface Props {
  connection: Connection;
  folderName?: string;
  onEdit: () => void;
  /** Ouvrir un onglet et se connecter (absent si l'onglet est déjà ouvert). */
  onConnect?: () => void;
  onDelete: () => void;
  onForgetFingerprint: () => void;
  /** Largeur du panneau en pixels (réglable en glissant son bord gauche). */
  width?: number;
  onResize?: (width: number) => void;
  /** Fiche repliée vers la droite : seules quelques icônes d'action restent visibles. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

export function InfoPanel({ connection, folderName, onEdit, onConnect, onDelete, onForgetFingerprint, width, onResize, collapsed, onToggleCollapsed }: Props) {
  const [confirming, setConfirming] = useState(false);
  const rdp = useRdpControls(connection.id);
  const [extError, setExtError] = useState<string>();
  /** Infobulle de la fiche repliée : texte et position de l'icône survolée. */
  const [tip, setTip] = useState<{ title: string; sub?: React.ReactNode; x: number; y: number }>();
  const openExternal = () => {
    setExtError(undefined);
    return (rdp ? rdp.openExternal() : api.rdpLaunch(connection.id)).catch((e) => setExtError(errorMessage(e)));
  };
  const [pubKey, setPubKey] = useState<string>();
  const [woke, setWoke] = useState<string>();
  const wake = async () => {
    try {
      await api.wakeOnLan(connection.id);
      setWoke(tr("Paquet de réveil envoyé."));
    } catch (e) {
      setWoke(errorMessage(e));
    }
    setTimeout(() => setWoke(undefined), 4000);
  };
  const copyPublicKey = async () => {
    try {
      await navigator.clipboard.writeText(await api.sshPublicKey(connection.id));
      setPubKey(tr("Clé publique copiée."));
    } catch (e) {
      setPubKey(errorMessage(e));
    }
    setTimeout(() => setPubKey(undefined), 3000);
  };
  const rows: [string, string][] = [
    [tr("Protocole"), protocolLabel(connection.protocol)],
    connection.protocol === "web"
      ? [tr("Adresse"), webUrl(connection)]
      : connection.protocol === "serial"
        ? [tr("Port série"), `${connection.host} · ${connection.baud ?? 9600} ${tr("bauds")}`]
        : [tr("Hôte"), `${connection.host}:${connection.port}`],
    ...(connection.credentialName ? [[tr("Identifiants"), connection.credentialName] as [string, string]] : []),
    ...(connection.jumpName ? [[tr("Bastion"), connection.jumpName] as [string, string]] : []),
    ...(connection.protocol === "serial"
      ? []
      : ([
          [tr("Utilisateur"), connection.username || "—"],
          [tr("Mot de passe"), connection.hasPassword ? tr("•••••• (dans le coffre)") : "—"],
        ] as [string, string][])),
    ...(connection.protocol === "ssh" ? [[tr("Clé privée"), connection.hasPrivateKey ? tr("Dans le coffre") : "—"] as [string, string]] : []),
    ...(connection.tunnels?.length
      ? [[tr("Tunnels"), connection.tunnels.map((t) => `${t.localPort} → ${t.remoteHost}:${t.remotePort}`).join("\n")] as [string, string]]
      : []),
    ...(connection.mac ? [[tr("Adresse MAC"), connection.mac] as [string, string]] : []),
    [tr("Dossier"), folderName ?? "—"],
  ];
  const collapseHandle = onToggleCollapsed && (
    <button
      className="panel-collapse left"
      data-tour="info-collapse"
      title={collapsed ? tr("Déplier la fiche de connexion") : tr("Replier la fiche de connexion")}
      aria-label={collapsed ? tr("Déplier la fiche de connexion") : tr("Replier la fiche de connexion")}
      aria-expanded={!collapsed}
      onClick={() => {
        setTip(undefined);
        onToggleCollapsed();
      }}
    >
      {collapsed ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
    </button>
  );

  if (collapsed) {
    /** Bouton de la fiche repliée, avec son infobulle à gauche. */
    const tipFor = (title: string, sub?: React.ReactNode) => ({
      onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        setTip({ title, sub, x: window.innerWidth - r.left + 10, y: r.top + r.height / 2 });
      },
      onFocus: (e: React.FocusEvent<HTMLElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        setTip({ title, sub, x: window.innerWidth - r.left + 10, y: r.top + r.height / 2 });
      },
      onMouseLeave: () => setTip(undefined),
      onBlur: () => setTip(undefined),
    });
    return (
      <div className="info-wrap collapsed">
        {collapseHandle}
        <aside className="info info-icons" data-tour="info" aria-label={connection.name}>
          <span className="icon-node static" tabIndex={0} {...tipFor(connection.name, <><ProtocolBadge protocol={connection.protocol} /> {connection.host}{connection.port ? `:${connection.port}` : ""}</>)}>
            <ProtocolIcon protocol={connection.protocol} />
          </span>
          <div className="icon-sep" />
          {onConnect && (
            <button className="icon-node" aria-label={tr("Se connecter")} onClick={onConnect} {...tipFor(tr("Se connecter"))}><Play size={17} /></button>
          )}
          {connection.protocol === "rdp" && rdp && (
            <button className="icon-node" aria-label={tr("Ctrl+Alt+Suppr")} onClick={rdp.ctrlAltDel} {...tipFor(tr("Envoyer Ctrl+Alt+Suppr au serveur"))}><Keyboard size={17} /></button>
          )}
          {connection.protocol === "rdp" && (
            <button className="icon-node" aria-label={tr("Client Windows")} onClick={openExternal} {...tipFor(tr("Ouvrir dans le client Bureau à distance de Windows"), extError)}><ExternalLink size={17} /></button>
          )}
          {connection.mac && (
            <button className="icon-node" aria-label={tr("Réveiller (Wake-on-LAN)")} onClick={wake} {...tipFor(tr("Réveiller (Wake-on-LAN)"), woke)}><Power size={17} /></button>
          )}
          <button className="icon-node" aria-label={tr("Modifier")} onClick={onEdit} {...tipFor(tr("Modifier"))}><Pencil size={17} /></button>
        </aside>
        {tip && (
          <div className="icon-tip left" role="tooltip" style={{ right: tip.x, top: tip.y }}>
            <strong>{tip.title}</strong>
            {tip.sub && <span>{tip.sub}</span>}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="info-wrap" style={width ? { width } : undefined}>
      {collapseHandle}
      {onResize && (
        <PanelResizer
          panel={INFO_PANEL}
          edge="left"
          width={width ?? INFO_PANEL.def}
          onResize={onResize}
          label={tr("Largeur de la fiche de connexion")}
        />
      )}
      <aside className="info" data-tour="info">
        <h3>{connection.name}</h3>
        <p className="muted">{connection.description || tr("Pas de description")}</p>
        {rows.map(([k, v]) => (
          <div className="kv" key={k}>
            <span>{k}</span>
            <span>{v}</span>
          </div>
        ))}
        {(connection.protocol === "ssh" || connection.protocol === "rdp") && (
          <div className="fingerprint">
            <span className="muted">{connection.protocol === "rdp" ? tr("Empreinte du certificat") : tr("Empreinte du serveur")}</span>
            {connection.fingerprint ? (
              <>
                <code>{connection.fingerprint}</code>
                <button className="link" onClick={onForgetFingerprint}>{tr("Oublier (serveur réinstallé)")}</button>
              </>
            ) : (
              <span className="muted small">{tr("Sera mémorisée à la première connexion.")}</span>
            )}
          </div>
        )}
        {connection.protocol === "ssh" && connection.hasPrivateKey && (
          <button className="link pubkey" onClick={copyPublicKey}>
            {pubKey ? <><Check size={12} /> {pubKey}</> : <><Copy size={12} /> {tr("Copier la clé publique")}</>}
          </button>
        )}
        {connection.mac && (
          <button className="link pubkey" onClick={wake}>
            {woke ? <><Check size={12} /> {woke}</> : <><Power size={12} /> {tr("Réveiller (Wake-on-LAN)")}</>}
          </button>
        )}
        {onConnect && (
          <button className="primary info-connect" onClick={onConnect}><Play size={14} /> {tr("Se connecter")}</button>
        )}
        {connection.protocol === "rdp" && (
          <div className="actions stack">
            {rdp && (
              <button className="secondary" title={tr("Envoyer Ctrl+Alt+Suppr au serveur")} onClick={rdp.ctrlAltDel}>
                <Keyboard size={14} /> {tr("Ctrl+Alt+Suppr")}
              </button>
            )}
            <button className="secondary" title={tr("Ouvrir dans le client Bureau à distance de Windows")} onClick={openExternal}>
              <ExternalLink size={14} /> {tr("Client Windows")}
            </button>
            {extError && <p className="error">{extError}</p>}
          </div>
        )}
        <div className="actions">
          <button className="secondary" onClick={onEdit}><Pencil size={14} /> {tr("Modifier")}</button>
          <button
            className={confirming ? "danger" : "secondary"}
            onClick={() => (confirming ? onDelete() : setConfirming(true))}
            onMouseLeave={() => setConfirming(false)}
          >
            {confirming ? tr("Confirmer ?") : <><Trash2 size={14} /> {tr("Supprimer")}</>}
          </button>
        </div>
      </aside>
    </div>
  );
}
