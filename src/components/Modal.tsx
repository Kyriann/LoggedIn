import { X } from "lucide-react";
import type { ReactNode } from "react";
import { tr } from "../i18n";
import { useBackdropClose } from "../backdrop";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="overlay center" {...backdrop.overlay} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className={`modal${wide ? " wide" : ""}`} {...backdrop.content}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} title={tr("Fermer")}><X size={16} /></button>
        </header>
        {children}
      </div>
    </div>
  );
}
