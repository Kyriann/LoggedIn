import { ChevronDown, ChevronRight, CornerDownLeft, Settings2, SquareCode } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Snippet, SnippetFolder } from "../types";
import { groupSnippets, loadMenuCollapsed, menuGroups, saveMenuCollapsed } from "../snippetFolders";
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
  const [folders, setFolders] = useState<SnippetFolder[]>([]);
  const [q, setQ] = useState("");
  /** Groupes repliés (identifiant du dossier, "" pour « Sans dossier »), mémorisés. */
  const [collapsed, setCollapsed] = useState<Set<string>>(loadMenuCollapsed);
  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      saveMenuCollapsed(next);
      return next;
    });
  const box = useRef<HTMLDivElement>(null);
  /** Position de la liste : sous le bouton, alignée à droite (le bouton est dans la barre des onglets). */
  const [pos, setPos] = useState<{ top: number; right: number }>();

  useEffect(() => {
    if (!open) return;
    Promise.all([api.listSnippets(), api.listSnippetFolders()])
      .then(([s, f]) => {
        setList(s);
        setFolders(f);
      })
      .catch(() => {});
  }, [open, version]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const needle = q.toLowerCase();
  const sections = groupSnippets(folders, list)
    .map((sec) => ({ ...sec, items: sec.items.filter((s) => (s.name + " " + s.command + " " + sec.path).toLowerCase().includes(needle)) }))
    .filter((sec) => sec.items.length > 0);
  const shown = sections.flatMap((sec) => sec.items);
  const withHeaders = sections.length > 1 || (sections.length === 1 && sections[0].id !== null);
  // Pendant une recherche, tout est déplié pour voir chaque résultat.
  const groups = menuGroups(folders, sections, withHeaders && !q ? collapsed : new Set());
  const send = (s: Snippet, run: boolean) => {
    onSend(run ? s.command + "\r" : s.command);
    setOpen(false);
  };

  return (
    <div className="snippets" data-tour="snippets" ref={box}>
      <button
        className={`info-toggle tool-toggle${open ? " on" : ""}`}
        title={tr("Snippets : commandes enregistrées")}
        aria-label="Snippets"
        aria-expanded={open}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
          setOpen(!open);
        }}
      >
        <SquareCode size={16} />
      </button>
      {open && (
        <div className="snippets-pop" style={pos} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          <input autoFocus placeholder={tr("Rechercher une commande…")} value={q} onChange={(e) => setQ(e.target.value)} />
          <ul>
            {shown.length === 0 && <li className="muted empty">{list.length ? tr("Aucun résultat") : tr("Aucune commande enregistrée")}</li>}
            {groups.flatMap(({ section: sec, collapsed: shut, count }) => [
              withHeaders ? (
                <li key={`h-${sec.id ?? ""}`} className="snippets-group">
                  <button
                    aria-expanded={!shut}
                    title={shut ? tr("Déplier") : tr("Replier")}
                    onClick={() => toggle(sec.id ?? "")}
                  >
                    {shut ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    <span className="snippets-group-name">{sec.path}</span>
                    {shut && <span className="snippets-group-count">{count}</span>}
                  </button>
                </li>
              ) : null,
              ...(shut ? [] : sec.items).map((s) => (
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
              )),
            ])}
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
