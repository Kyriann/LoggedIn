import { useMemo, useState } from "react";
import type { Connection, Folder } from "../types";
import { ProtocolBadge } from "./ProtocolBadge";

interface Props {
  folders: Folder[];
  selectedId?: string;
  openIds: Set<string>;
  onOpen: (c: Connection) => void;
}

export function Sidebar({ folders, selectedId, openIds, onOpen }: Props) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return folders;
    return folders
      .map((f) => ({
        ...f,
        connections: f.connections.filter((c) =>
          [c.name, c.host, c.protocol, c.description ?? ""].some((v) => v.toLowerCase().includes(q)),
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
        <button className="icon-btn" title="Nouvelle connexion">＋</button>
      </header>
      <input
        className="search"
        placeholder="Rechercher un hôte, un dossier…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <nav className="tree">
        {filtered.map((f) => {
          const isCollapsed = collapsed.has(f.id) && !query;
          return (
            <div key={f.id}>
              <button className="folder" onClick={() => toggle(f.id)}>
                <span className="chevron">{isCollapsed ? "▸" : "▾"}</span>
                {f.name}
                <span className="count">{f.connections.length}</span>
              </button>
              {!isCollapsed &&
                f.connections.map((c) => (
                  <button
                    key={c.id}
                    className={`node${c.id === selectedId ? " selected" : ""}`}
                    onDoubleClick={() => onOpen(c)}
                    onClick={() => onOpen(c)}
                    title={`${c.host}:${c.port}`}
                  >
                    <ProtocolBadge protocol={c.protocol} />
                    <span className="node-name">{c.name}</span>
                    {openIds.has(c.id) && <span className="dot" title="Session ouverte" />}
                  </button>
                ))}
            </div>
          );
        })}
        {filtered.length === 0 && <p className="empty">Aucune connexion ne correspond.</p>}
      </nav>
    </aside>
  );
}
