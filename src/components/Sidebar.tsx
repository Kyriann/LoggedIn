import { FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { Connection, Folder } from "../types";
import { ProtocolBadge } from "./ProtocolBadge";

interface Props {
  folders: Folder[];
  selectedId?: string;
  openIds: Set<string>;
  onOpen: (c: Connection) => void;
  onConnect: (c: Connection) => void;
  onNewConnection: (folderId?: string) => void;
  onNewFolder: () => void;
  onRenameFolder: (f: Folder) => void;
  onDeleteFolder: (f: Folder) => void;
}

export function Sidebar({ folders, selectedId, openIds, onOpen, onConnect, onNewConnection, onNewFolder, onRenameFolder, onDeleteFolder }: Props) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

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

  return (
    <aside className="sidebar">
      <header className="sidebar-head">
        <span>CONNEXIONS</span>
        <span>
          <button className="icon-btn" title="Nouveau dossier" onClick={onNewFolder}><FolderPlus size={15} /></button>
          <button className="icon-btn" title="Nouvelle connexion" onClick={() => onNewConnection()}><Plus size={15} /></button>
        </span>
      </header>
      <input className="search" placeholder="Rechercher un hôte, un dossier…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <nav className="tree">
        {filtered.map((f) => {
          const isCollapsed = collapsed.has(f.id) && !query;
          return (
            <div key={f.id}>
              <div className="folder">
                <button className="folder-toggle" onClick={() => toggle(f.id)}>
                  <span className="chevron">{isCollapsed ? "▸" : "▾"}</span>
                  {f.name}
                </button>
                <span className="folder-tools">
                  <button title="Ajouter une connexion ici" onClick={() => onNewConnection(f.id)}><Plus size={13} /></button>
                  <button title="Renommer" onClick={() => onRenameFolder(f)}><Pencil size={12} /></button>
                  <button title="Supprimer le dossier" onClick={() => onDeleteFolder(f)}><Trash2 size={12} /></button>
                </span>
                <span className="count">{f.connections.length}</span>
              </div>
              {!isCollapsed &&
                f.connections.map((c) => (
                  <button key={c.id} className={`node${c.id === selectedId ? " selected" : ""}`} onClick={() => onOpen(c)} onDoubleClick={() => onConnect(c)} title={`${c.host}:${c.port} · double-clic pour se connecter`}>
                    <ProtocolBadge protocol={c.protocol} />
                    <span className="node-name">{c.name}</span>
                    {openIds.has(c.id) && <span className="dot" title="Session ouverte" />}
                  </button>
                ))}
              {!isCollapsed && f.connections.length === 0 && !query && (
                <button className="node empty-node" onClick={() => onNewConnection(f.id)}>Dossier vide · ajouter une connexion</button>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && query && <p className="empty">Aucune connexion ne correspond.</p>}
      </nav>
    </aside>
  );
}
