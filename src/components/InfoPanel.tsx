import { Check, Copy, ExternalLink, Keyboard, Pencil, Play, Power, Trash2 } from "lucide-react";
import { api, errorMessage } from "../api";
import { useState } from "react";
import type { Connection } from "../types";
import { tr } from "../i18n";
import { webUrl } from "./WebConsole";
import { protocolLabel } from "./ProtocolBadge";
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
}

export function InfoPanel({ connection, folderName, onEdit, onConnect, onDelete, onForgetFingerprint, width, onResize }: Props) {
  const [confirming, setConfirming] = useState(false);
  const rdp = useRdpControls(connection.id);
  const [extError, setExtError] = useState<string>();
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
  return (
    <div className="info-wrap" style={width ? { width } : undefined}>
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
