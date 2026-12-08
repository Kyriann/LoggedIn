import { useState } from "react";
import { api, errorMessage } from "../api";
import { Modal } from "./Modal";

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

  const doImport = async () => {
    setError(undefined);
    try {
      const r = await api.importVault();
      if (!r) return;
      onChanged();
      notify(`${r.imported} connexion${r.imported > 1 ? "s" : ""} importée${r.imported > 1 ? "s" : ""}${r.skipped ? `, ${r.skipped} ignorée(s) (protocole non pris en charge)` : ""}.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const doExport = async (format: "json" | "csv") => {
    setError(undefined);
    try {
      const n = await api.exportVault(format, includePasswords);
      if (n !== null) notify(`${n} connexion${n > 1 ? "s" : ""} exportée${n > 1 ? "s" : ""} en ${format.toUpperCase()}.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Modal title="Coffre" onClose={onClose}>
      <div className="vault-panel">
        <div className="vault-state">
          <span className="big-lock">🔓</span>
          <div>
            <strong>Coffre déverrouillé</strong>
            <p className="muted">{connectionCount} connexions · AES-256-GCM + Argon2id</p>
          </div>
          <button className="ghost" onClick={onLock}>Verrouiller</button>
        </div>

        <section>
          <h3>Importer</h3>
          <p className="muted">Fichier JSON ou CSV (séparateur ; ou ,). Les exports CSV de mRemoteNG sont reconnus. Les connexions sont ajoutées aux dossiers existants.</p>
          <button className="secondary" onClick={doImport}>📥 Importer un fichier…</button>
        </section>

        <section>
          <h3>Exporter</h3>
          <div className="row">
            <button className="secondary" onClick={() => doExport("json")}>📤 Exporter en JSON</button>
            <button className="secondary" onClick={() => doExport("csv")}>📤 Exporter en CSV</button>
          </div>
          <label className="check">
            <input type="checkbox" checked={includePasswords} onChange={(e) => setIncludePasswords(e.target.checked)} />
            Inclure les mots de passe
          </label>
          {includePasswords && (
            <p className="warning">⚠️ Les mots de passe seront écrits en clair dans le fichier exporté. Supprimez-le après usage.</p>
          )}
        </section>
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}
