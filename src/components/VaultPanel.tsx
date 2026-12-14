import { FileDown, FileUp, LockOpen, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { api, errorMessage } from "../api";
import { Modal } from "./Modal";
import { tr } from "../i18n";

interface Props {
  connectionCount: number;
  onClose: () => void;
  onChanged: () => void;
  onLock: () => void;
  notify: (msg: string) => void;
}

/** Gestion du coffre : import, export, verrouillage. */
export function VaultPanel({ connectionCount, onClose, onChanged, onLock, notify }: Props) {
  const [includePasswords, setIncludePasswords] = useState(false);
  const [error, setError] = useState<string>();
  const [mrngPassword, setMrngPassword] = useState("");

  const doImport = async () => {
    setError(undefined);
    try {
      const path = await api.pickImportFile();
      if (!path) return;
      const r = await api.importVault(path, mrngPassword);
      onChanged();
      notify(tr("{n} connexion(s) importée(s).", { n: r.imported }) + (r.skipped ? " " + tr("{n} ignorée(s) : protocole non pris en charge.", { n: r.skipped }) : "") +
        (r.passwordsSkipped ? " " + tr("{n} mot(s) de passe chiffré(s) non récupéré(s) : à saisir dans les fiches.", { n: r.passwordsSkipped }) : ""));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const doExport = async (format: "json" | "csv") => {
    setError(undefined);
    try {
      const n = await api.exportVault(format, includePasswords);
      if (n !== null) notify(tr("{n} connexion(s) exportée(s) en {f}.", { n, f: format.toUpperCase() }));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Modal title={tr("Coffre")} onClose={onClose}>
      <div className="vault-panel">
        <div className="vault-state">
          <span className="big-lock"><LockOpen size={22} /></span>
          <div>
            <strong>{tr("Coffre déverrouillé")}</strong>
            <p className="muted">{connectionCount} connexions · AES-256-GCM + Argon2id</p>
            <p className="pq-badge" title={tr("Chiffrement symétrique 256 bits : même face à un ordinateur quantique (algorithme de Grover), la sécurité reste équivalente à 128 bits.")}>
              <ShieldCheck size={13} /> {tr("Résistant aux ordinateurs quantiques")}
            </p>
          </div>
          <button className="ghost" onClick={onLock}>{tr("Verrouiller")}</button>
        </div>

        <section>
          <h3>{tr("Importer")}</h3>
          <p className="muted">
            {tr("JSON, CSV (séparateur ; ou ,),")} <strong>{tr("confCons.xml de mRemoteNG")}</strong> {tr("ou")} <strong>{tr("fichier .rdg de RDCMan")}</strong>{tr(", avec leurs dossiers. Les connexions sont ajoutées à celles du coffre.")}
          </p>
          <div className="row">
            <input
              className="grow"
              type="password"
              value={mrngPassword}
              onChange={(e) => setMrngPassword(e.target.value)}
              placeholder={tr("Mot de passe mRemoteNG (si personnalisé)")}
            />
            <button className="secondary" onClick={doImport}><FileUp size={15} /> {tr("Importer un fichier…")}</button>
          </div>
        </section>

        <section>
          <h3>{tr("Exporter")}</h3>
          <div className="row">
            <button className="secondary" onClick={() => doExport("json")}><FileDown size={15} /> {tr("Exporter en JSON")}</button>
            <button className="secondary" onClick={() => doExport("csv")}><FileDown size={15} /> {tr("Exporter en CSV")}</button>
          </div>
          <label className="check">
            <input type="checkbox" checked={includePasswords} onChange={(e) => setIncludePasswords(e.target.checked)} />
            {tr("Inclure les mots de passe")}
          </label>
          {includePasswords && (
            <p className="warning">{tr("Les mots de passe seront écrits en clair dans le fichier exporté. Supprimez-le après usage.")}</p>
          )}
        </section>
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}
