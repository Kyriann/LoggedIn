import { useState } from "react";
import { api, errorMessage } from "../api";
import type { Folder } from "../types";
import { Modal } from "./Modal";
import { tr } from "../i18n";

export function FolderDialog({ folder, onClose, onSaved }: { folder?: Folder; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(folder?.name ?? "");
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.saveFolder(folder?.id ?? null, name);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Modal title={folder ? tr("Renommer le dossier") : tr("Nouveau dossier")} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>{tr("Nom du dossier")}<input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Clients")} /></label>
        {error && <p className="error">{error}</p>}
        <footer>
          <button type="button" className="ghost" onClick={onClose}>{tr("Annuler")}</button>
          <button className="primary">{folder ? tr("Renommer") : tr("Créer")}</button>
        </footer>
      </form>
    </Modal>
  );
}
