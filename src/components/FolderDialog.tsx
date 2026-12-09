import { useState } from "react";
import { api, errorMessage } from "../api";
import type { Folder } from "../types";
import { Modal } from "./Modal";
import { tr } from "../i18n";
import { folderOptions, isWithin } from "../folders";

interface Props {
  folders: Folder[];
  /** Dossier à renommer ou déplacer ; absent pour en créer un. */
  folder?: Folder;
  /** Dossier parent proposé pour un nouveau dossier. */
  parentId?: string;
  onClose: () => void;
  onSaved: () => void;
}

export function FolderDialog({ folders, folder, parentId, onClose, onSaved }: Props) {
  const [name, setName] = useState(folder?.name ?? "");
  const [parent, setParent] = useState(folder ? folder.parentId ?? "" : parentId ?? "");
  const [error, setError] = useState<string>();
  // Un dossier ne peut pas être rangé dans lui-même ni dans un de ses sous-dossiers.
  const options = folderOptions(folders).filter((o) => !folder || !isWithin(folders, o.id, folder.id));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.saveFolder(folder?.id ?? null, name, parent || null);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Modal title={folder ? tr("Modifier le dossier") : parentId ? tr("Nouveau sous-dossier") : tr("Nouveau dossier")} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>{tr("Nom du dossier")}<input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Clients")} /></label>
        <label>
          {tr("Ranger dans")}
          <select value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">{tr("(Racine)")}</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        {error && <p className="error">{error}</p>}
        <footer>
          <button type="button" className="ghost" onClick={onClose}>{tr("Annuler")}</button>
          <button className="primary">{folder ? tr("Enregistrer") : tr("Créer")}</button>
        </footer>
      </form>
    </Modal>
  );
}
