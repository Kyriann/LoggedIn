import { Clock, FolderPlus, Pencil, Play, Plus, Star, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Connection, Folder } from "../types";
import { ProtocolBadge } from "./ProtocolBadge";
import { tr } from "../i18n";

interface Props {
  /** Arbre masqué (Ctrl+B) : il reste monté pour garder la recherche et les dossiers repliés. */
  hidden?: boolean;
  folders: Folder[];
  selectedId?: string;
  openIds: Set<string>;
  recentIds: string[];
  /** Temps de réponse en ms, null si injoignable ; absent si non vérifié. */
  availability: Record<string, number | null>;
  onOpen: (c: Connection) => void;
  onConnect: (c: Connection) => void;
  onConnectAll: (f: Folder) => void;
  onToggleFavorite: (c: Connection) => void;
  onMove: (id: string, folderId: string, beforeId?: string) => void;
  onNewConnection: (folderId?: string) => void;
  onNewFolder: () => void;
  onRenameFolder: (f: Folder) => void;
  onDeleteFolder: (f: Folder) => void;
}

interface Drag {
  id: string;
  name: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  folderId?: string;
  beforeId?: string;
}

/**
 * Arbre des connexions : favoris, récents, dossiers.
 * Le glisser-déposer est fait à la souris (et non en HTML5), pour ne pas entrer
 * en conflit avec le dépôt de fichiers de Windows utilisé par le panneau SFTP.
 */
export function Sidebar(props: Props) {
  const { folders, selectedId, openIds, recentIds, availability, onOpen, onConnect, onConnectAll, onToggleFavorite, onMove } = props;
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<Drag>();
  const dragRef = useRef<Drag>(undefined);
  const justDropped = useRef(false);

  const all = useMemo(() => folders.flatMap((f) => f.connections), [folders]);
  const byId = useMemo(() => new Map(all.map((c) => [c.id, c])), [all]);
  const favorites = all.filter((c) => c.favorite);
  const recents = recentIds.map((id) => byId.get(id)).filter((c): c is Connection => !!c).slice(0, 5);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return folders;
    return folders
      .map((f) => ({
        ...f,
        connections: f.connections.filter((c) =>
          [c.name, c.host, c.protocol, c.description ?? "", f.name].some((v) => v.toLowerCase().includes(q)),
        ),
      }))
      .filter((f) => f.connections.length > 0);
  }, [folders, query]);

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Glisser-déposer
  useEffect(() => {
    if (!drag) return;
    const move = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const active = d.active || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 5;
      let folderId: string | undefined;
      let beforeId: string | undefined;
      if (active) {
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const node = el?.closest<HTMLElement>("[data-conn-id]");
        const folder = el?.closest<HTMLElement>("[data-folder-id]");
        folderId = folder?.dataset.folderId;
        if (node && node.dataset.connId !== d.id) {
          const r = node.getBoundingClientRect();
          const after = e.clientY > r.top + r.height / 2;
          const list = folders.find((f) => f.id === folderId)?.connections ?? [];
          const i = list.findIndex((c) => c.id === node.dataset.connId);
          beforeId = after ? list[i + 1]?.id : node.dataset.connId;
          if (beforeId === d.id) beforeId = list[i + 2]?.id;
        }
      }
      const next = { ...d, x: e.clientX, y: e.clientY, active, folderId, beforeId };
      dragRef.current = next;
      setDrag(next);
    };
    const up = () => {
      const d = dragRef.current;
      dragRef.current = undefined;
      setDrag(undefined);
      if (d?.active) {
        justDropped.current = true;
        setTimeout(() => (justDropped.current = false), 0);
        if (d.folderId) onMove(d.id, d.folderId, d.beforeId);
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [drag !== undefined, folders]); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (e: React.MouseEvent, c: Connection) => {
    if (e.button !== 0 || query) return;
    e.preventDefault();
    const d = { id: c.id, name: c.name, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false };
    dragRef.current = d;
    setDrag(d);
  };

  const node = (c: Connection, opts: { draggable: boolean; indent?: boolean }) => {
    const dropBefore = drag?.active && drag.beforeId === c.id;
    return (
      <div
        key={c.id}
        data-conn-id={opts.draggable ? c.id : undefined}
        className={`node${c.id === selectedId ? " selected" : ""}${drag?.active && drag.id === c.id ? " dragging" : ""}${dropBefore ? " drop-before" : ""}`}
        onMouseDown={opts.draggable ? (e) => startDrag(e, c) : undefined}
        onClick={() => !justDropped.current && onOpen(c)}
        onDoubleClick={() => onConnect(c)}
        title={`${c.host}:${c.port} · double-clic pour se connecter`}
      >
        <ProtocolBadge protocol={c.protocol} />
        <span className="node-name">{c.name}</span>
        <button
          className="quick-play"
          title={tr("Se connecter")}
          aria-label={tr("Se connecter à {n}", { n: c.name })}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onConnect(c);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <Play size={11} />
        </button>
        {c.id in availability && (
          <span
            className={`avail ${availability[c.id] === null ? "down" : "up"}`}
            title={availability[c.id] === null ? tr("{h} ne répond pas", { h: `${c.host}:${c.port}` }) : tr("{h} répond ({ms} ms)", { h: `${c.host}:${c.port}`, ms: availability[c.id] ?? 0 })}
          />
        )}
        {openIds.has(c.id) && <span className="dot" title={tr("Session ouverte")} />}
        <button
          className={`star${c.favorite ? " on" : ""}`}
          title={c.favorite ? tr("Retirer des favoris") : tr("Ajouter aux favoris")}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(c);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <Star size={13} />
        </button>
      </div>
    );
  };

  return (
    <aside className={`sidebar${drag?.active ? " is-dragging" : ""}`} hidden={props.hidden}>
      <header className="sidebar-head">
        <span>{tr("CONNEXIONS")}</span>
        <span>
          <button className="icon-btn" title={tr("Nouveau dossier")} onClick={props.onNewFolder}><FolderPlus size={15} /></button>
          <button className="icon-btn" title={tr("Nouvelle connexion")} onClick={() => props.onNewConnection()}><Plus size={15} /></button>
        </span>
      </header>
      <input className="search" placeholder={tr("Rechercher un hôte, un dossier…")} value={query} onChange={(e) => setQuery(e.target.value)} />
      <nav className="tree">
        {!query && favorites.length > 0 && (
          <section className="tree-section">
            <div className="section-title"><Star size={12} /> {tr("Favoris")}</div>
            {favorites.map((c) => node(c, { draggable: false }))}
          </section>
        )}
        {!query && recents.length > 0 && (
          <section className="tree-section">
            <div className="section-title"><Clock size={12} /> {tr("Récents")}</div>
            {recents.map((c) => node(c, { draggable: false }))}
          </section>
        )}
        {filtered.map((f) => {
          const isCollapsed = collapsed.has(f.id) && !query;
          const dropHere = drag?.active && drag.folderId === f.id;
          return (
            <div key={f.id} data-folder-id={f.id} className={`folder-block${dropHere ? " drop-target" : ""}`}>
              <div className="folder">
                <button className="folder-toggle" onClick={() => toggle(f.id)}>
                  <span className="chevron">{isCollapsed ? "▸" : "▾"}</span>
                  {f.name}
                </button>
                <span className="folder-tools">
                  {f.connections.length > 0 && (
                    <button title={tr("Se connecter à tout le dossier")} onClick={() => onConnectAll(f)}><Play size={12} /></button>
                  )}
                  <button title={tr("Ajouter une connexion ici")} onClick={() => props.onNewConnection(f.id)}><Plus size={13} /></button>
                  <button title={tr("Renommer")} onClick={() => props.onRenameFolder(f)}><Pencil size={12} /></button>
                  <button title={tr("Supprimer le dossier")} onClick={() => props.onDeleteFolder(f)}><Trash2 size={12} /></button>
                </span>
                <span className="count">{f.connections.length}</span>
              </div>
              {!isCollapsed && f.connections.map((c) => node(c, { draggable: true }))}
              {!isCollapsed && f.connections.length === 0 && !query && (
                <button className="node empty-node" onClick={() => props.onNewConnection(f.id)}>{tr("Dossier vide · ajouter une connexion")}</button>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && query && <p className="empty">{tr("Aucune connexion ne correspond.")}</p>}
      </nav>
      {drag?.active && (
        <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }}>
          {byId.get(drag.id) && <ProtocolBadge protocol={byId.get(drag.id)!.protocol} />}
          {drag.name}
        </div>
      )}
    </aside>
  );
}
