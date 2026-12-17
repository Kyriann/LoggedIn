import { ChevronLeft, ChevronRight, Clock, CopyPlus, FolderInput, FolderOutput, FolderPlus, Pencil, Play, Plus, Star, Trash2 } from "lucide-react";
import { allowsSeveralSessions } from "../tabs";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Connection, Folder } from "../types";
import { ProtocolBadge, ProtocolIcon, protocolLabel } from "./ProtocolBadge";
import { tr } from "../i18n";
import { TREE_PANEL } from "../panelWidth";
import { PanelResizer } from "./PanelResizer";
import { childFolders, folderOptions, folderPath, isWithin, totalConnections } from "../folders";

interface Props {
  /** Arbre masqué (Ctrl+B) : il reste monté pour garder la recherche et les dossiers repliés. */
  hidden?: boolean;
  /** Largeur du panneau en pixels (réglable en glissant son bord droit). */
  width?: number;
  onResize?: (width: number) => void;
  /** Arbre replié vers la gauche : seules les icônes des connexions restent visibles. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  folders: Folder[];
  selectedId?: string;
  openIds: Set<string>;
  recentIds: string[];
  /** Temps de réponse en ms, null si injoignable ; absent si non vérifié. */
  availability: Record<string, number | null>;
  onOpen: (c: Connection) => void;
  onConnect: (c: Connection) => void;
  /** Ouvre une session de plus vers une machine déjà ouverte (SSH, Telnet). */
  onConnectAgain?: (c: Connection) => void;
  /** Glisser une connexion au-dessus de l'espace de travail (vue partagée). */
  onWorkspaceHover?: (x: number, y: number) => void;
  /** Connexion lâchée : vrai si l'espace de travail l'a prise. */
  onWorkspaceDrop?: (c: Connection) => boolean;
  onConnectAll: (f: Folder) => void;
  onToggleFavorite: (c: Connection) => void;
  /** Déplace une ou plusieurs connexions (dans l'ordre donné) vers un dossier. */
  onMove: (ids: string[], folderId: string, beforeId?: string) => void;
  onNewConnection: (folderId?: string) => void;
  onNewFolder: (parentId?: string) => void;
  /** Range un dossier dans un autre (null : à la racine). */
  onMoveFolder: (f: Folder, parentId: string | null, beforeId?: string) => void;
  onEditConnection: (c: Connection) => void;
  onDeleteConnection: (c: Connection) => void;
  onDeleteConnections: (cs: Connection[]) => void;
  onRenameFolder: (f: Folder) => void;
  onDeleteFolder: (f: Folder) => void;
}

interface Drag {
  /** Connexion ou dossier déplacé. */
  kind: "conn" | "folder";
  id: string;
  /** Connexions déplacées ensemble (sélection multiple), dans l'ordre de l'arbre. */
  ids?: string[];
  name: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  /** Dossier visé ; "" pour la racine (dossier déplacé seulement). */
  folderId?: string;
  beforeId?: string;
  /** Dossier déplacé : se place juste avant ce dossier. */
  beforeFolderId?: string;
}

/** Menu du clic droit sur une connexion ou un dossier. */
interface Menu {
  x: number;
  y: number;
  conn?: Connection;
  /** Plusieurs connexions sélectionnées (Ctrl+clic, Maj+clic). */
  conns?: Connection[];
  folder?: Folder;
  /** Deuxième clic sur « Supprimer » attendu. */
  confirm?: boolean;
  /** Liste des dossiers affichée pour « Déplacer vers ». */
  pickFolder?: boolean;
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
  const [menu, setMenu] = useState<Menu>();
  // Sélection multiple : Ctrl+clic ajoute ou retire, Maj+clic prend la plage depuis le dernier clic.
  const [multi, setMulti] = useState<Set<string>>(new Set());
  const anchor = useRef<string>(undefined);
  /** Infobulle de l'arbre replié : connexion survolée et position de son icône. */
  const [tip, setTip] = useState<{ c: Connection; x: number; y: number }>();

  // Échap vide la sélection (une connexion supprimée y reste sans effet : elle n'est plus affichée).
  useEffect(() => {
    if (multi.size === 0) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMulti(new Set());
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [multi.size]);

  const clickNode = (e: React.MouseEvent, c: Connection) => {
    if (justDropped.current) return;
    if (e.ctrlKey || e.metaKey) {
      setMulti((prev) => {
        const next = new Set(prev.size ? prev : selectedId && selectedId !== c.id ? [selectedId] : []);
        if (next.has(c.id)) next.delete(c.id);
        else next.add(c.id);
        return next;
      });
      anchor.current = c.id;
      return;
    }
    if (e.shiftKey && (anchor.current ?? selectedId)) {
      // Ordre affiché dans l'arbre (hors favoris et récents).
      const order = [...document.querySelectorAll<HTMLElement>(".tree [data-conn-id]")].map((el) => el.dataset.connId!);
      const a = order.indexOf((anchor.current ?? selectedId)!);
      const b = order.indexOf(c.id);
      if (a >= 0 && b >= 0) {
        setMulti(new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)));
        return;
      }
    }
    setMulti(new Set());
    anchor.current = c.id;
    onOpen(c);
  };

  /** Connexions dans l'ordre de l'arbre (pour garder cet ordre une fois déplacées). */
  const orderOf = (cs: Connection[]) => {
    const pos = new Map(all.map((c, i) => [c.id, i]));
    return cs.map((c) => c.id).sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));
  };

  // Le menu se ferme au clic ailleurs, à Échap, au défilement ou si la fenêtre perd le focus.
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      // En capture, « blur » arrive aussi pour chaque élément qui perd le focus : seule la fenêtre compte.
      if (e.type === "blur" && e.target !== window) return;
      if (e.type === "mousedown" && (e.target as HTMLElement).closest?.(".ctx-menu")) return;
      setMenu(undefined);
    };
    const events = ["mousedown", "keydown", "blur", "resize"] as const;
    events.forEach((t) => window.addEventListener(t, close, true));
    document.addEventListener("scroll", close, true);
    return () => {
      events.forEach((t) => window.removeEventListener(t, close, true));
      document.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const openMenu = (e: React.MouseEvent, m: Omit<Menu, "x" | "y">) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ ...m, x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 160) });
  };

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
      let beforeFolderId: string | undefined;
      if (active) {
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const node = el?.closest<HTMLElement>("[data-conn-id]");
        const folder = el?.closest<HTMLElement>("[data-folder-id]");
        folderId = folder?.dataset.folderId;
        if (d.kind === "folder") {
          // Haut de l'en-tête d'un dossier : se placer avant lui ; ailleurs : dedans.
          const header = el?.closest<HTMLElement>(".folder");
          const target = header ? folders.find((f) => f.id === header.parentElement?.dataset.folderId) : undefined;
          if (header && target && !isWithin(folders, target.id, d.id)) {
            const r = header.getBoundingClientRect();
            if (e.clientY < r.top + r.height * 0.4) {
              beforeFolderId = target.id;
              folderId = target.parentId && folders.some((f) => f.id === target.parentId) ? target.parentId : "";
            }
          }
          // Un dossier ne se range ni dans lui-même ni dans un de ses sous-dossiers.
          if (folderId && isWithin(folders, folderId, d.id)) folderId = undefined;
          else if (!folderId && !beforeFolderId && el?.closest(".tree")) folderId = "";
        } else if (node && node.dataset.connId !== d.id) {
          const r = node.getBoundingClientRect();
          const after = e.clientY > r.top + r.height / 2;
          const list = folders.find((f) => f.id === folderId)?.connections ?? [];
          const i = list.findIndex((c) => c.id === node.dataset.connId);
          const moving = new Set(d.ids ?? [d.id]);
          if (moving.has(node.dataset.connId!)) {
            // Au-dessus d'une connexion déplacée : pas de position précise, à la fin du dossier.
            beforeId = undefined;
          } else {
            let j = after ? i + 1 : i;
            while (list[j] && moving.has(list[j].id)) j++;
            beforeId = list[j]?.id;
          }
        }
      }
      // Une seule connexion peut aussi partir vers l'espace de travail (vue partagée).
      if (active && d.kind === "conn" && !d.ids) props.onWorkspaceHover?.(e.clientX, e.clientY);
      const next = { ...d, x: e.clientX, y: e.clientY, active, folderId, beforeId, beforeFolderId };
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
        const conn = d.kind === "conn" && !d.ids ? all.find((c) => c.id === d.id) : undefined;
        if (conn && props.onWorkspaceDrop?.(conn)) return;
        if (d.kind === "conn" && d.folderId) {
          onMove(d.ids ?? [d.id], d.folderId, d.beforeId);
          if (d.ids) setMulti(new Set());
        }
        if (d.kind === "folder" && d.folderId !== undefined) {
          const f = folders.find((x) => x.id === d.id);
          const parent = d.folderId || null;
          if (f && (d.beforeFolderId || (f.parentId ?? null) !== parent)) props.onMoveFolder(f, parent, d.beforeFolderId);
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
    // Une connexion de la sélection multiple entraîne toute la sélection, dans l'ordre de l'arbre.
    let ids: string[] | undefined;
    // Les connexions des dossiers repliés comptent aussi : l'ordre vient des données, pas de l'affichage.
    if (multi.has(c.id) && multi.size > 1) ids = orderOf(all.filter((x) => multi.has(x.id)));
    const name = ids ? tr("{n} connexions", { n: ids.length }) : c.name;
    const d: Drag = { kind: "conn", id: c.id, ids, name, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false };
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
    const dropHere = drag?.active && drag.folderId === f.id && !drag.beforeFolderId;
    const dropBefore = drag?.active && drag.beforeFolderId === f.id;
    const children = nested ? childFolders(folders, f.id) : [];
    const count = nested ? totalConnections(folders, f.id) : f.connections.length;
    return (
      <div key={f.id} data-folder-id={f.id} className={`folder-block${dropHere ? " drop-target" : ""}${drag?.active && drag.kind === "folder" && drag.id === f.id ? " dragging" : ""}`}>
        <div className={`folder${dropBefore ? " drop-before" : ""}`} onMouseDown={(e) => startFolderDrag(e, f)} onContextMenu={(e) => openMenu(e, { folder: f })}>
          <button className="folder-toggle" onClick={() => !justDropped.current && toggle(f.id)}>
            <span className="chevron">{isCollapsed ? "▸" : "▾"}</span>
            <span className="folder-name" title={f.name}>{f.name}</span>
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
        className={`node${c.id === selectedId || multi.has(c.id) ? " selected" : ""}${drag?.active && (drag.ids ?? [drag.id]).includes(c.id) ? " dragging" : ""}${dropBefore ? " drop-before" : ""}`}
        onMouseDown={opts.draggable ? (e) => startDrag(e, c) : undefined}
        onClick={(e) => clickNode(e, c)}
        onDoubleClick={() => onConnect(c)}
        onContextMenu={(e) => {
          const sel = [...multi].map((id) => byId.get(id)).filter((x): x is Connection => !!x);
          const picked = multi.has(c.id) && sel.length > 1 ? sel : undefined;
          if (!picked) setMulti(new Set());
          openMenu(e, picked ? { conns: picked } : { conn: c });
        }}
        title={`${c.name}\n${c.host}:${c.port} · ${tr("double-clic pour se connecter")}`}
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

  const collapseHandle = props.onToggleCollapsed && (
    <button
      className="panel-collapse"
      data-tour="tree-collapse"
      title={props.collapsed ? tr("Déplier l'arbre des connexions") : tr("Replier l'arbre des connexions")}
      aria-label={props.collapsed ? tr("Déplier l'arbre des connexions") : tr("Replier l'arbre des connexions")}
      aria-expanded={!props.collapsed}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => {
        setTip(undefined);
        props.onToggleCollapsed?.();
      }}
    >
      {props.collapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
    </button>
  );

  /** Icône d'une connexion dans l'arbre replié (même clic, double-clic et clic droit que déplié). */
  const iconNode = (c: Connection, key: string) => (
    <button
      key={key}
      className={`icon-node${c.id === selectedId || multi.has(c.id) ? " selected" : ""}`}
      aria-label={`${c.name} (${protocolLabel(c.protocol)})`}
      onClick={(e) => clickNode(e, c)}
      onDoubleClick={() => onConnect(c)}
      onContextMenu={(e) => {
        setMulti(new Set());
        setTip(undefined);
        openMenu(e, { conn: c });
      }}
      onMouseEnter={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setTip({ c, x: r.right + 10, y: r.top + r.height / 2 });
      }}
      onMouseLeave={() => setTip(undefined)}
      onFocus={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setTip({ c, x: r.right + 10, y: r.top + r.height / 2 });
      }}
      onBlur={() => setTip(undefined)}
    >
      <ProtocolIcon protocol={c.protocol} />
      {openIds.has(c.id) && <span className="dot" />}
      {c.id in availability && availability[c.id] === null && <span className="avail down" />}
    </button>
  );

  /** Dossiers dans l'ordre de l'arbre (sous-dossiers compris). */
  const flatFolders = (parentId: string | null): Folder[] =>
    childFolders(folders, parentId).flatMap((f) => [f, ...flatFolders(f.id)]);

  if (props.collapsed) {
    return (
      <aside className="sidebar collapsed" hidden={props.hidden} data-tour="sidebar" onScroll={() => setTip(undefined)}>
        <header className="sidebar-head">
          <button className="icon-btn" title={tr("Nouvelle connexion")} onClick={() => props.onNewConnection()}><Plus size={15} /></button>
        </header>
        <nav className="icon-tree" onScroll={() => setTip(undefined)}>
          {favorites.length > 0 && (
            <section className="icon-section" aria-label={tr("Favoris")}>
              <div className="icon-sep" title={tr("Favoris")}><Star size={10} /></div>
              {favorites.map((c) => iconNode(c, `fav-${c.id}`))}
            </section>
          )}
          {flatFolders(null)
            .filter((f) => f.connections.length > 0)
            .map((f) => (
              <section key={f.id} className="icon-section" aria-label={folderPath(folders, f.id)}>
                <div className="icon-sep" title={folderPath(folders, f.id)} />
                {f.connections.map((c) => iconNode(c, c.id))}
              </section>
            ))}
        </nav>
        {tip && (
          <div className="icon-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
            <strong>{tip.c.name}</strong>
            <span><ProtocolBadge protocol={tip.c.protocol} /> {tip.c.host}{tip.c.port ? `:${tip.c.port}` : ""}</span>
          </div>
        )}
        {menu?.conn && (
          <div className="ctx-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
            <button role="menuitem" onClick={() => { setMenu(undefined); onConnect(menu.conn!); }}><Play size={13} /> {tr("Se connecter")}</button>
            {openIds.has(menu.conn.id) && allowsSeveralSessions(menu.conn.protocol) && props.onConnectAgain && (
              <button role="menuitem" onClick={() => { setMenu(undefined); props.onConnectAgain!(menu.conn!); }}><CopyPlus size={13} /> {tr("Nouvelle session")}</button>
            )}
            <button role="menuitem" onClick={() => { setMenu(undefined); props.onEditConnection(menu.conn!); }}><Pencil size={13} /> {tr("Modifier")}</button>
            <button role="menuitem" onClick={() => { setMenu(undefined); onToggleFavorite(menu.conn!); }}><Star size={13} /> {menu.conn.favorite ? tr("Retirer des favoris") : tr("Ajouter aux favoris")}</button>
          </div>
        )}
        {collapseHandle}
      </aside>
    );
  }

  return (
    <aside
      className={`sidebar${drag?.active ? " is-dragging" : ""}`}
      hidden={props.hidden}
      data-tour="sidebar"
      style={props.width ? { width: props.width } : undefined}
    >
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
          <div className={`root-drop${drag.folderId === "" && !drag.beforeFolderId ? " drop-target" : ""}`}><FolderInput size={13} /> {tr("Déposer ici pour mettre à la racine")}</div>
        )}
        {filtered.length === 0 && query && <p className="empty">{tr("Aucune connexion ne correspond.")}</p>}
      </nav>
      {menu && (
        <div className="ctx-menu" role="menu" style={{ left: menu.x, top: menu.pickFolder ? Math.max(8, Math.min(menu.y, window.innerHeight - 330)) : menu.y }}>
          {menu.conns && (() => {
            const cs = menu.conns;
            return (
              <>
                <div className="ctx-title">{tr("{n} connexions sélectionnées", { n: cs.length })}</div>
                <button role="menuitem" onClick={() => { setMenu(undefined); cs.forEach((c) => onConnect(c)); }}><Play size={13} /> {tr("Se connecter à toutes")}</button>
                <button role="menuitem" aria-expanded={!!menu.pickFolder} onClick={() => setMenu({ ...menu, pickFolder: !menu.pickFolder, confirm: false })}><FolderOutput size={13} /> {tr("Déplacer vers…")}</button>
                {menu.pickFolder && (
                  <div className="ctx-folders">
                    {folderOptions(folders).map((o) => (
                      <button key={o.id} role="menuitem" onClick={() => { setMenu(undefined); setMulti(new Set()); onMove(orderOf(cs), o.id); }}>{o.label}</button>
                    ))}
                  </div>
                )}
                <hr />
                <button role="menuitem" className="danger" onClick={() => (menu.confirm ? (setMenu(undefined), setMulti(new Set()), props.onDeleteConnections(cs)) : setMenu({ ...menu, confirm: true }))}>
                  <Trash2 size={13} /> {menu.confirm ? tr("Confirmer la suppression") : tr("Supprimer les {n} connexions", { n: cs.length })}
                </button>
              </>
            );
          })()}
          {menu.conn && (() => {
            const c = menu.conn;
            return (
              <>
                <button role="menuitem" onClick={() => { setMenu(undefined); onConnect(c); }}><Play size={13} /> {tr("Se connecter")}</button>
                {openIds.has(c.id) && allowsSeveralSessions(c.protocol) && props.onConnectAgain && (
                  <button role="menuitem" onClick={() => { setMenu(undefined); props.onConnectAgain!(c); }}><CopyPlus size={13} /> {tr("Nouvelle session")}</button>
                )}
                <button role="menuitem" onClick={() => { setMenu(undefined); props.onEditConnection(c); }}><Pencil size={13} /> {tr("Modifier")}</button>
                <button role="menuitem" onClick={() => { setMenu(undefined); onToggleFavorite(c); }}><Star size={13} /> {c.favorite ? tr("Retirer des favoris") : tr("Ajouter aux favoris")}</button>
                <hr />
                <button role="menuitem" className="danger" onClick={() => (menu.confirm ? (setMenu(undefined), props.onDeleteConnection(c)) : setMenu({ ...menu, confirm: true }))}>
                  <Trash2 size={13} /> {menu.confirm ? tr("Confirmer la suppression") : tr("Supprimer")}
                </button>
              </>
            );
          })()}
          {menu.folder && (() => {
            const f = menu.folder;
            return (
              <>
                <button role="menuitem" onClick={() => { setMenu(undefined); props.onNewConnection(f.id); }}><Plus size={13} /> {tr("Ajouter une connexion ici")}</button>
                <button role="menuitem" onClick={() => { setMenu(undefined); props.onNewFolder(f.id); }}><FolderPlus size={13} /> {tr("Nouveau sous-dossier")}</button>
                <button role="menuitem" onClick={() => { setMenu(undefined); props.onRenameFolder(f); }}><Pencil size={13} /> {tr("Renommer ou déplacer")}</button>
                <hr />
                <button role="menuitem" className="danger" onClick={() => { setMenu(undefined); props.onDeleteFolder(f); }}><Trash2 size={13} /> {tr("Supprimer le dossier")}</button>
              </>
            );
          })()}
        </div>
      )}
      {drag?.active && (
        <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }}>
          {drag.kind === "conn" && !drag.ids && byId.get(drag.id) && <ProtocolBadge protocol={byId.get(drag.id)!.protocol} />}
          {drag.name}
        </div>
      )}
      {props.onResize && (
        <PanelResizer
          panel={TREE_PANEL}
          edge="right"
          width={props.width ?? TREE_PANEL.def}
          onResize={props.onResize}
          label={tr("Largeur de l'arbre des connexions")}
        />
      )}
      {collapseHandle}
    </aside>
  );
}

