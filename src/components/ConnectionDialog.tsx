import { Check, Copy, KeyRound, Link2, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import { DEFAULT_PORTS, type Connection, type Credential, type Folder, type GeneratedKey, type Protocol, type Tunnel } from "../types";
import { Modal } from "./Modal";
import { protocolLabel } from "./ProtocolBadge";
import { PasswordField } from "./PasswordField";
import { tr } from "../i18n";
import { folderOptions } from "../folders";

interface Props {
  folders: Folder[];
  /** Connexion à modifier, ou absente pour une création. */
  connection?: Connection;
  folderId?: string;
  onClose: () => void;
  onSaved: () => void;
}

export function ConnectionDialog({ folders, connection, folderId, onClose, onSaved }: Props) {
  const [form, setForm] = useState({
    folderId: folderId ?? folders[0]?.id ?? "",
    name: connection?.name ?? "",
    protocol: connection?.protocol ?? ("ssh" as Protocol),
    host: connection?.host ?? "",
    port: connection?.port ? String(connection.port) : "",
    username: connection?.username ?? "",
    description: connection?.description ?? "",
    credentialId: connection?.credentialId ?? "",
    jumpId: connection?.jumpId ?? "",
    mac: connection?.mac ?? "",
    baud: String(connection?.baud ?? 9600),
  });
  const [serialPorts, setSerialPorts] = useState<string[]>([]);
  useEffect(() => {
    if (form.protocol === "serial") api.serialPorts().then(setSerialPorts).catch(() => {});
  }, [form.protocol]);
  type TunnelRow = { localPort: string; remoteHost: string; remotePort: string };
  const [tunnels, setTunnels] = useState<TunnelRow[]>(
    (connection?.tunnels ?? []).map((t) => ({ localPort: String(t.localPort), remoteHost: t.remoteHost, remotePort: String(t.remotePort) })),
  );
  const setTunnel = (i: number, k: keyof TunnelRow, v: string) => setTunnels(tunnels.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  const [credentials, setCredentials] = useState<Credential[]>([]);
  useEffect(() => {
    api.listCredentials().then(setCredentials).catch(() => {});
  }, []);
  // Un bastion est une connexion SSH sans rebond elle-même (une seule étape).
  const jumpHosts = folders
    .flatMap((f) => f.connections)
    .filter((c) => c.protocol === "ssh" && c.id !== connection?.id && !c.jumpId);
  const shared = credentials.find((k) => k.id === form.credentialId);
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [privateKey, setPrivateKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [generated, setGenerated] = useState<GeneratedKey>();
  const [copied, setCopied] = useState(false);
  const generateKey = async () => {
    try {
      const k = await api.sshGenerateKey(`${form.username || "loggedin"}@${form.name || "loggedin"}`);
      setPrivateKey(k.privateKey);
      setClearKey(false);
      setGenerated(k);
      setCopied(false);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const isGenerated = !!generated && privateKey === generated.privateKey;

  const loadKeyFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) file.text().then(setPrivateKey);
    e.target.value = "";
  };
  const [error, setError] = useState<string>();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed: Tunnel[] = [];
    for (const t of tunnels) {
      if (!t.localPort && !t.remoteHost && !t.remotePort) continue;
      const localPort = Number(t.localPort), remotePort = Number(t.remotePort);
      if (!(localPort > 0 && localPort < 65536 && remotePort > 0 && remotePort < 65536) || !t.remoteHost.trim())
        return setError(tr("Redirection de port incomplète : indiquez le port local, l'hôte et le port distants."));
      parsed.push({ localPort, remoteHost: t.remoteHost.trim(), remotePort });
    }
    try {
      await api.saveConnection({
        id: connection?.id,
        ...form,
        credentialId: form.credentialId || null,
        tunnels: form.protocol === "ssh" ? parsed : [],
        jumpId: form.protocol === "ssh" ? form.jumpId || null : null,
        mac: form.mac,
        baud: form.protocol === "serial" ? Number(form.baud) : undefined,
        port: form.port ? Number(form.port) : undefined,
        password: form.credentialId ? undefined : clearPassword ? "" : password || (connection ? undefined : ""),
        privateKey: form.credentialId ? undefined : form.protocol !== "ssh" || clearKey ? (connection?.hasPrivateKey ? "" : undefined) : privateKey || undefined,
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Modal title={connection ? tr("Modifier {name}", { name: connection.name }) : tr("Nouvelle connexion")} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <div className="protocols">
          {(["ssh", "rdp", "vnc", "web", "telnet", "serial"] as Protocol[]).map((p) => (
            <button type="button" key={p} className={`proto badge-${p}${form.protocol === p ? " on" : ""}`} onClick={() => setForm({ ...form, protocol: p })}>
              {protocolLabel(p)}
            </button>
          ))}
        </div>
        <label>{tr("Nom")}<input autoFocus required value={form.name} onChange={set("name")} placeholder="web-prod-01" /></label>
        {form.protocol === "serial" ? (
          <div className="row">
            <label className="grow">
              {tr("Port série")}
              <input required list="serial-ports" value={form.host} onChange={set("host")} placeholder="COM3" spellCheck={false} />
              <datalist id="serial-ports">{serialPorts.map((p) => <option key={p} value={p} />)}</datalist>
            </label>
            <label className="port">
              {tr("Vitesse")}
              <select value={form.baud} onChange={set("baud")}>
                {[1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
          </div>
        ) : (
          <div className="row">
            <label className="grow">{tr("Hôte")}<input required value={form.host} onChange={set("host")} placeholder={form.protocol === "web" ? "https://ilo-srv01.corp.local" : tr("10.0.1.21 ou serveur.domaine.fr")} /></label>
            <label className="port">{tr("Port")}<input inputMode="numeric" value={form.port} onChange={set("port")} placeholder={String(DEFAULT_PORTS[form.protocol])} /></label>
          </div>
        )}
        {form.protocol === "serial" && <p className="hint">{tr("8 bits, sans parité, 1 bit d'arrêt (8N1). Exemples : COM3 sous Windows, /dev/ttyUSB0 sous Linux.")}</p>}
        {form.protocol === "telnet" && <p className="hint warn-hint">{tr("Telnet n'est pas chiffré : à réserver aux équipements qui n'ont pas SSH, sur un réseau maîtrisé.")}</p>}
        {form.protocol !== "serial" && (<>
        <label>
          {tr("Identifiants")}
          <select value={form.credentialId} onChange={set("credentialId")}>
            <option value="">{tr("Propres à cette connexion")}</option>
            {credentials.map((k) => (
              <option key={k.id} value={k.id}>{k.name}{k.username ? ` (${k.username})` : ""}</option>
            ))}
          </select>
        </label>
        {shared ? (
          <div className="cred-linked">
            <Link2 size={14} /> {tr("Utilise")} <strong>{shared.name}</strong>
            {shared.username ? ` · ${shared.username}` : ""}
            {shared.hasPassword ? " · mot de passe" : ""}
            {shared.hasPrivateKey ? tr(" · clé SSH") : ""}
          </div>
        ) : (
          <>
            <div className="row">
              <label className="grow">{tr("Utilisateur")}<input value={form.username} onChange={set("username")} placeholder={form.protocol === "rdp" ? tr("DOMAINE\\utilisateur") : "admin"} /></label>
              <label className="grow">
                {tr("Mot de passe")}
                <PasswordField value={password} disabled={clearPassword} onChange={setPassword} placeholder={connection?.hasPassword ? tr("•••••• (inchangé)") : tr("Facultatif")} />
              </label>
            </div>
            {connection?.hasPassword && (
              <label className="check">
                <input type="checkbox" checked={clearPassword} onChange={(e) => setClearPassword(e.target.checked)} />
                {tr("Supprimer le mot de passe enregistré")}
              </label>
            )}
            {form.protocol === "ssh" && (
              <div className="key-box">
                <div className="key-head">
                  <span>{tr("Clé privée SSH")} {connection?.hasPrivateKey && !privateKey && !clearKey && <em>{tr("· enregistrée dans le coffre")}</em>}</span>
                  <span className="key-actions">
                    <button type="button" className="link" onClick={generateKey}>{tr("Générer une clé")}</button>
                    <label className="link">
                      {tr("Charger un fichier…")}
                      <input type="file" hidden onChange={loadKeyFile} />
                    </label>
                  </span>
                </div>
                {isGenerated ? (
                  <div className="generated-key">
                    <div className="cred-linked"><KeyRound size={14} /> {tr("Nouvelle clé Ed25519. La clé privée sera enregistrée dans le coffre.")}</div>
                    <span className="muted small">{tr("Clé publique, à ajouter dans ~/.ssh/authorized_keys du serveur :")}</span>
                    <code>{generated.publicKey}</code>
                    <span className="muted small fp">{generated.fingerprint}</span>
                    <div className="key-head">
                      <span />
                      <span className="key-actions">
                        <button type="button" className="link" onClick={() => navigator.clipboard.writeText(generated.publicKey).then(() => setCopied(true))}>
                          {copied ? <><Check size={12} /> {tr("Copiée")}</> : <><Copy size={12} /> {tr("Copier")}</>}
                        </button>
                        <button type="button" className="link" onClick={() => { setPrivateKey(""); setGenerated(undefined); }}>{tr("Annuler")}</button>
                      </span>
                    </div>
                  </div>
                ) : (
                <textarea
                  rows={3}
                  value={privateKey}
                  disabled={clearKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                  placeholder={connection?.hasPrivateKey ? tr("Laisser vide pour garder la clé actuelle") : tr("Facultatif : collez une clé (-----BEGIN OPENSSH PRIVATE KEY-----…). Le mot de passe sert alors de phrase de passe.")}
                  spellCheck={false}
                />
                )}
                {connection?.hasPrivateKey && !isGenerated && (
                  <label className="check">
                    <input type="checkbox" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} />
                    {tr("Supprimer la clé enregistrée")}
                  </label>
                )}
              </div>
            )}
          </>
        )}
        </>)}
        {form.protocol === "ssh" && (
          <label>
            {tr("Bastion (rebond)")}
            <select value={form.jumpId} onChange={set("jumpId")}>
              <option value="">{tr("Aucun, connexion directe")}</option>
              {jumpHosts.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.host})</option>
              ))}
            </select>
          </label>
        )}
        {form.protocol === "ssh" && (
          <div className="tunnels">
            <div className="key-head">
              <span>{tr("Redirections de ports (tunnels)")}</span>
              <button type="button" className="link" onClick={() => setTunnels([...tunnels, { localPort: "", remoteHost: "localhost", remotePort: "" }])}>
                <Plus size={13} /> {tr("Ajouter")}
              </button>
            </div>
            {tunnels.length === 0 && <p className="hint">{tr("Exemple : le port 5432 d'un serveur de base de données accessible depuis ce serveur, sur 127.0.0.1:15432 de ce PC.")}</p>}
            {tunnels.map((t, i) => (
              <div key={i} className="tunnel-row">
                <input inputMode="numeric" placeholder={tr("Port local")} value={t.localPort} onChange={(e) => setTunnel(i, "localPort", e.target.value)} />
                <span className="arrow">→</span>
                <input placeholder={tr("Hôte distant")} value={t.remoteHost} onChange={(e) => setTunnel(i, "remoteHost", e.target.value)} />
                <span className="arrow">:</span>
                <input inputMode="numeric" placeholder={tr("Port")} value={t.remotePort} onChange={(e) => setTunnel(i, "remotePort", e.target.value)} />
                <button type="button" className="icon-btn" title={tr("Retirer")} onClick={() => setTunnels(tunnels.filter((_, j) => j !== i))}><X size={14} /></button>
              </div>
            ))}
          </div>
        )}
        <label>
          {tr("Dossier")}
          <select value={form.folderId} onChange={set("folderId")}>
            {folderOptions(folders).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        <label>{tr("Description")}<input value={form.description} onChange={set("description")} placeholder={tr("Facultatif")} /></label>
        {form.protocol !== "serial" && <label>{tr("Adresse MAC (Wake-on-LAN)")}<input value={form.mac} onChange={set("mac")} placeholder={tr("Facultatif, pour réveiller la machine")} spellCheck={false} /></label>}
        {error && <p className="error">{error}</p>}
        <footer>
          <button type="button" className="ghost" onClick={onClose}>{tr("Annuler")}</button>
          <button className="primary">{connection ? tr("Enregistrer") : tr("Ajouter")}</button>
        </footer>
      </form>
    </Modal>
  );
}
