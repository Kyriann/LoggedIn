import { Building2, Loader2, Radar } from "lucide-react";
import { useMemo, useState } from "react";
import { api, errorMessage } from "../api";
import { DEFAULT_PORTS, type Connection, type Found, type Folder, type Protocol } from "../types";
import { Modal } from "./Modal";
import { tr } from "../i18n";
import { folderOptions } from "../folders";

const PORT_PROTOCOL: [number, Protocol][] = [[22, "ssh"], [3389, "rdp"], [5900, "vnc"], [443, "web"], [23, "telnet"]];

/** Protocole proposé pour une machine trouvée : RDP si Windows, sinon le premier port ouvert. */
function guess(f: Found): Protocol {
  for (const [port, p] of PORT_PROTOCOL) if (f.ports.includes(port)) return p;
  return "ssh";
}

interface Row extends Found {
  selected: boolean;
  protocol: Protocol;
  exists: boolean;
}

/** Découverte de machines : scan du réseau ou annuaire Active Directory. */
export function DiscoverDialog({ folders, onClose, onAdded }: { folders: Folder[]; onClose: () => void; onAdded: (n: number) => void }) {
  const [mode, setMode] = useState<"scan" | "ad">("scan");
  const [range, setRange] = useState("192.168.1.0/24");
  const [ports, setPorts] = useState<number[]>([22, 3389, 5900]);
  const [base, setBase] = useState("");
  const [rows, setRows] = useState<Row[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [folderId, setFolderId] = useState(folders[0]?.id ?? "");

  // Déjà présente : même hôte, ou même nom (une fiche par IP et la même par nom DNS).
  const known = useMemo(
    () => new Set(folders.flatMap((f) => f.connections).flatMap((c: Connection) => [c.host.toLowerCase(), c.name.toLowerCase()])),
    [folders],
  );

  const run = async () => {
    setBusy(true);
    setError(undefined);
    setRows(undefined);
    try {
      const found = mode === "scan" ? await api.discoverScan(range, ports) : await api.discoverAd(base.trim() || null);
      setRows(
        found.map((f) => {
          const exists = known.has(f.host.toLowerCase()) || (!!f.name && known.has(f.name.toLowerCase()));
          return { ...f, protocol: guess(f), exists, selected: !exists };
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const selected = rows?.filter((r) => r.selected) ?? [];
  const add = async () => {
    setBusy(true);
    try {
      for (const r of selected) {
        await api.saveConnection({
          folderId,
          name: r.name || r.host,
          protocol: r.protocol,
          host: r.host,
          port: r.protocol === "web" ? 443 : DEFAULT_PORTS[r.protocol],
          description: r.description || r.os || undefined,
          password: "",
        });
      }
      onAdded(selected.length);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const update = (i: number, patch: Partial<Row>) => setRows(rows?.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Modal title={tr("Découvrir des machines")} onClose={onClose} wide>
      <div className="discover">
        <div className="segmented">
          <button className={mode === "scan" ? "on" : ""} onClick={() => { setMode("scan"); setRows(undefined); }}><Radar size={13} /> {tr("Scan du réseau")}</button>
          <button className={mode === "ad" ? "on" : ""} onClick={() => { setMode("ad"); setRows(undefined); }}><Building2 size={13} /> Active Directory</button>
        </div>
        <form className="discover-bar" onSubmit={(e) => { e.preventDefault(); run(); }}>
          {mode === "scan" ? (
            <>
              <label className="grow">{tr("Plage d'adresses")}<input value={range} onChange={(e) => setRange(e.target.value)} placeholder="192.168.1.0/24" spellCheck={false} /></label>
              <div className="discover-ports">
                {[[22, "SSH"], [3389, "RDP"], [5900, "VNC"], [443, "HTTPS"], [23, "Telnet"]].map(([p, l]) => (
                  <label key={p} className="check">
                    <input type="checkbox" checked={ports.includes(p as number)} onChange={(e) => setPorts(e.target.checked ? [...ports, p as number] : ports.filter((x) => x !== p))} />
                    {l}
                  </label>
                ))}
              </div>
            </>
          ) : (
            <label className="grow">
              {tr("Base de recherche (facultatif)")}
              <input value={base} onChange={(e) => setBase(e.target.value)} placeholder="OU=Serveurs,DC=corp,DC=local" spellCheck={false} />
            </label>
          )}
          <button className="primary" disabled={busy || (mode === "scan" && ports.length === 0)}>
            {busy && !rows ? <Loader2 size={14} className="spin" /> : null} {mode === "scan" ? tr("Scanner") : tr("Lire l'annuaire")}
          </button>
        </form>
        <p className="hint">
          {mode === "scan"
            ? tr("Une simple ouverture de connexion TCP sur les ports choisis, 1024 adresses au plus. Ne scannez que des réseaux que vous administrez.")
            : tr("Lecture des ordinateurs actifs avec votre session Windows : aucun mot de passe n'est demandé ni enregistré.")}
        </p>
        {error && <p className="error">{error}</p>}
        {rows && (
          <div className="discover-list">
            {rows.length === 0 && <p className="muted">{tr("Aucune machine trouvée.")}</p>}
            {rows.map((r, i) => (
              <label key={r.host} className={`discover-row${r.exists ? " exists" : ""}`}>
                <input type="checkbox" checked={r.selected} onChange={(e) => update(i, { selected: e.target.checked })} />
                <span className="grow">
                  <strong>{r.name || r.host}</strong>
                  <span className="muted small"> {r.name ? r.host : ""} {r.os ? `· ${r.os}` : ""} {r.exists ? `· ${tr("déjà dans le coffre")}` : ""}</span>
                </span>
                {r.ports.length > 0 && mode === "scan" && <span className="muted small">{r.ports.join(", ")}</span>}
                <select value={r.protocol} onChange={(e) => update(i, { protocol: e.target.value as Protocol })}>
                  {(["ssh", "rdp", "vnc", "web", "telnet"] as Protocol[]).map((p) => <option key={p} value={p}>{p.toUpperCase()}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
      </div>
      {rows && rows.length > 0 && (
        <footer className="discover-foot">
          <label className="discover-folder">
            {tr("Dossier")}
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              {folderOptions(folders).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <button type="button" className="ghost" onClick={onClose}>{tr("Annuler")}</button>
          <button type="button" className="primary" disabled={busy || selected.length === 0} onClick={add}>
            {tr("Ajouter {n} connexions", { n: selected.length })}
          </button>
        </footer>
      )}
    </Modal>
  );
}
