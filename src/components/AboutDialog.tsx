import { invoke, isTauri } from "@tauri-apps/api/core";
import { ExternalLink } from "lucide-react";
import { Modal } from "./Modal";
import { Logo } from "./Logo";
import { lang, tr } from "../i18n";
import { APP_BUILD_DATE, APP_VERSION, RELEASES_URL } from "../updater";

/** Auteur de l'application (repris de src-tauri/Cargo.toml). */
export const APP_AUTHOR = "Kyrian";

/** Date de publication de la version, au format de la langue de l'interface. */
export function releaseDateLabel(iso: string, language: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(language === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** Fenêtre « À propos » : nom, version, date de publication, page des mises à jour et auteur. */
export function AboutDialog({ onClose, notify }: { onClose: () => void; notify: (msg: string) => void }) {
  const openReleases = () => {
    // Lien fixe ouvert par le cœur Rust (navigateur par défaut) ; aucune adresse venant de l'interface.
    if (!isTauri()) return void window.open(RELEASES_URL, "_blank", "noopener");
    invoke("open_releases_page").catch((e) => notify(String(e)));
  };
  return (
    <Modal title={tr("À propos de LoggedIn")} onClose={onClose}>
      <div className="form about">
        <div className="about-head">
          <Logo size={44} />
          <div>
            <h3>LoggedIn</h3>
            <p className="muted">{tr("Gestionnaire de connexions à distance")}</p>
          </div>
        </div>
        <dl className="about-list">
          <dt>{tr("Version")}</dt>
          <dd>{APP_VERSION}</dd>
          <dt>{tr("Date de publication")}</dt>
          <dd>{releaseDateLabel(APP_BUILD_DATE, lang)}</dd>
          <dt>{tr("Mises à jour")}</dt>
          <dd><span className="about-url">{RELEASES_URL}</span></dd>
          <dt>{tr("Auteur")}</dt>
          <dd>{APP_AUTHOR}</dd>
        </dl>
        <footer>
          <button type="button" className="ghost" onClick={openReleases}>
            <ExternalLink size={14} /> {tr("Ouvrir la page des versions")}
          </button>
          <button type="button" className="primary" onClick={onClose} autoFocus>{tr("Fermer")}</button>
        </footer>
      </div>
    </Modal>
  );
}
