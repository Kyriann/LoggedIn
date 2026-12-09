import { Clock, FolderInput, FolderPlus, Pencil, Play, Plus, Star, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Connection, Folder } from "../types";
import { ProtocolBadge } from "./ProtocolBadge";
import { tr } from "../i18n";
import { childFolders, folderPath, isWithin, totalConnections } from "../folders";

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
  onNewFolder: (parentId?: string) => void;
  /** Range un dossier dans un autre (null : à la racine). */
  onMoveFolder: (f: Folder, parentId: string | null) => void;
  onRenameFolder: (f: Folder) => void;
  onDeleteFolder: (f: Folder) => void;
}

interface Drag {
  /** Connexion ou dossier déplacé. */
  kind: "conn" | "folder";
  id: string;
  name: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  /** Dossier visé ; "" pour la racine (dossier déplacé seulement). */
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
        name: folderPath(folders, f.id),
        connections: f.connections.filter((c) =>
          [c.name, c.host, c.protocol, c.description ?? "", folderPath(folders, f.id)].some((v) => v.toLowerCase().includes(q)),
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
        if (d.kind === "folder") {
          // Un dossier ne se range ni dans lui-même ni dans un de ses sous-dossiers.
          if (folderId && isWithin(folders, folderId, d.id)) folderId = undefined;
          else if (!folderId && el?.closest(".tree")) folderId = "";
        } else if (node && node.dataset.connId !== d.id) {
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
        if (d.kind === "conn" && d.folderId) onMove(d.id, d.folderId, d.beforeId);
        if (d.kind === "folder" && d.folderId !== undefined) {
          const f = folders.find((x) => x.id === d.id);
          const parent = d.folderId || null;
          if (f && (f.parentId ?? null) !== parent) props.onMoveFolder(f, parent);
        }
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
    const d: Drag = { kind: "conn", id: c.id, name: c.name, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false };
    dragRef.current = d;
    setDrag(d);
  };

  const startFolderDrag = (e: React.MouseEvent, f: Folder) => {
    if (e.button !== 0 || query) return;
    e.preventDefault();
    const d: Drag = { kind: "folder", id: f.id, name: f.name, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false };
    dragRef.current = d;
    setDrag(d);
  };

  const folderBlock = (f: Folder, nested: boolean) => {
    const isCollapsed = collapsed.has(f.id) && !query;
    const dropHere = drag?.active && drag.folderId === f.id;
    const children = nested ? childFolders(folders, f.id) : [];
    const count = nested ? totalConnections(folders, f.id) : f.connections.length;
    return (
      <div key={f.id} data-folder-id={f.id} className={`folder-block${dropHere ? " drop-target" : ""}${drag?.active && drag.kind === "folder" && drag.id === f.id ? " dragging" : ""}`}>
        <div className="folder" onMouseDown={(e) => startFolderDrag(e, f)}>
          <button className="folder-toggle" onClick={() => !justDropped.current && toggle(f.id)}>
            <span className="chevron">{isCollapsed ? "▸" : "▾"}</span>
            {f.name}
          </button>
          <span className="folder-tools" onMouseDown={(e) => e.stopPropagation()}>
            {f.connections.length > 0 && (
              <button title={tr("Se connecter à tout le dossier")} onClick={() => onConnectAll(f)}><Play size={12} /></button>
            )}
            <button title={tr("Ajouter une connexion ici")} onClick={() => props.onNewConnection(f.id)}><Plus size={13} /></button>
            <button title={tr("Nouveau sous-dossier")} onClick={() => props.onNewFolder(f.id)}><FolderPlus size={12} /></button>
            <button title={tr("Renommer ou déplacer")} onClick={() => props.onRenameFolder(f)}><Pencil size={12} /></button>
            <button title={tr("Supprimer le dossier")} onClick={() => props.onDeleteFolder(f)}><Trash2 size={12} /></button>
          </span>
          <span className="count">{count}</span>
        </div>
        {!isCollapsed && children.length > 0 && <div className="folder-children">{children.map((c) => folderBlock(c, true))}</div>}
        {!isCollapsed && f.connections.map((c) => node(c, { draggable: true }))}
        {!isCollapsed && f.connections.length === 0 && children.length === 0 && !query && (
          <button className="node empty-node" onClick={() => props.onNewConnection(f.id)}>{tr("Dossier vide · ajouter une connexion")}</button>
        )}
      </div>
    );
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
          <button className="icon-btn" title={tr("Nouveau dossier")} onClick={() => props.onNewFolder()}><FolderPlus size={15} /></button>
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
        {query ? filtered.map((f) => folderBlock(f, false)) : childFolders(folders, null).map((f) => folderBlock(f, true))}
        {drag?.active && drag.kind === "folder" && (
          <div className={`root-drop${drag.folderId === "" ? " drop-target" : ""}`}><FolderInput size={13} /> {tr("Déposer ici pour mettre à la racine")}</div>
        )}
        {filtered.length === 0 && query && <p className="empty">{tr("Aucune connexion ne correspond.")}</p>}
      </nav>
      {drag?.active && (
        <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }}>
          {drag.kind === "conn" && byId.get(drag.id) && <ProtocolBadge protocol={byId.get(drag.id)!.protocol} />}
          {drag.name}
        </div>
      )}
    </aside>
  );
}
