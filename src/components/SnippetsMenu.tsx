import { CornerDownLeft, Settings2, SquareCode } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Snippet } from "../types";
import { tr } from "../i18n";

interface Props {
  /** Envoie le texte au terminal. */
  onSend: (text: string) => void;
  onManage: () => void;
  /** Change quand la liste a été modifiée ailleurs. */
  version: number;
}

/** Bouton « Snippets » du terminal : coller une commande enregistrée, ou l'exécuter. */
export function SnippetsMenu({ onSend, onManage, version }: Props) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Snippet[]>([]);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) api.listSnippets().then(setList).catch(() => {});
  }, [open, version]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const shown = list.filter((s) => (s.name + " " + s.command).toLowerCase().includes(q.toLowerCase()));
  const send = (s: Snippet, run: boolean) => {
    onSend(run ? s.command + "\r" : s.command);
    setOpen(false);
  };

  return (
    <div className="snippets" data-tour="snippets" ref={box}>
      <button className="files-toggle static" title={tr("Commandes enregistrées")} onClick={() => setOpen(!open)}>
        <SquareCode size={14} /> Snippets
      </button>
      {open && (
        <div className="snippets-pop">
          <input autoFocus placeholder={tr("Rechercher une commande…")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setOpen(false)} />
          <ul>
            {shown.length === 0 && <li className="muted empty">{list.length ? tr("Aucun résultat") : tr("Aucune commande enregistrée")}</li>}
            {shown.map((s) => (
              <li key={s.id} onClick={() => send(s, false)} title={tr("Clic : coller sans exécuter")}>
                <div>
                  <strong>{s.name}</strong>
                  <code>{s.command}</code>
                </div>
                <button
                  title={tr("Exécuter")}
                  onClick={(e) => {
                    e.stopPropagation();
                    send(s, true);
                  }}
                >
                  <CornerDownLeft size={14} />
                </button>
              </li>
            ))}
          </ul>
          <button
            className="snippets-manage"
            onClick={() => {
              setOpen(false);
              onManage();
            }}
          >
            <Settings2 size={13} /> {tr("Gérer les commandes…")}
          </button>
        </div>
      )}
    </div>
  );
}
