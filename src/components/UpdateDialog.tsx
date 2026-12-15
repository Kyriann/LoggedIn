import { Download } from "lucide-react";
import { Modal } from "./Modal";
import { tr } from "../i18n";
import { APP_VERSION, type UpdateInfo } from "../updater";

/** Fenêtre affichée au démarrage, ou en cours de session, quand une nouvelle version est publiée. */
export function UpdateDialog({ update, progress, inSession, onInstall, onLater }: {
  update: UpdateInfo;
  /** undefined : pas commencé ; null : téléchargement sans taille connue ; nombre : pourcentage. */
  progress: number | null | undefined;
  /** Trouvée en cours de session : aucun bouton n'a le focus, pour qu'une touche Entrée ne lance rien. */
  inSession?: boolean;
  onInstall: () => void;
  onLater: () => void;
}) {
  const busy = progress !== undefined;
  return (
    <Modal title={tr("Mise à jour disponible")} onClose={busy ? () => {} : onLater}>
      <div className="form">
        <p>{tr("LoggedIn {v} est disponible (version installée : {current}).", { v: update.version, current: APP_VERSION })}</p>
        {update.notes && <p className="update-notes">{update.notes}</p>}
        <p className="hint">
          {update.portable
            ? tr("Version portable : téléchargez le nouveau zip, puis remplacez LoggedIn.exe en gardant le dossier LoggedIn-data (vos connexions et réglages).")
            : tr("Les sessions ouvertes seront fermées : l'application redémarre après l'installation.")}
        </p>
        <footer>
          <button type="button" className="ghost" disabled={busy} onClick={onLater}>{tr("Plus tard")}</button>
          <button type="button" className="primary" disabled={busy} onClick={onInstall} autoFocus={!inSession}>
            <Download size={14} />{" "}
            {busy
              ? tr("Téléchargement") + (progress !== null ? ` ${progress} %` : "…")
              : update.portable ? tr("Ouvrir la page de téléchargement") : tr("Mettre à jour maintenant")}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
