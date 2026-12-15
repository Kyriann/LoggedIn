import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { tr } from "../i18n";

/**
 * Fenêtre de dialogue. Un clic sur le fond ne la ferme jamais : sous Windows (WebView2), le clic
 * qui ramène LoggedIn au premier plan arrive comme un clic ordinaire, sans moyen fiable de le
 * reconnaître, et une saisie en cours serait perdue. On ferme avec la croix, Annuler ou Échap
 * (Échap marche aussi quand aucun champ n'a le focus, par exemple au retour dans l'application).
 */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (e.target === document.body || e.target === document.documentElement)) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="overlay center" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className={`modal${wide ? " wide" : ""}`}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} title={tr("Fermer")}><X size={16} /></button>
        </header>
        {children}
      </div>
    </div>
  );
}
