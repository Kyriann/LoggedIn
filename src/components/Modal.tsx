import { X } from "lucide-react";
import type { ReactNode } from "react";
import { tr } from "../i18n";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="overlay center" onMouseDown={onClose} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className={`modal${wide ? " wide" : ""}`} onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} title={tr("Fermer")}><X size={16} /></button>
        </header>
        {children}
      </div>
    </div>
  );
}
