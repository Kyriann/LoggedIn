import { useEffect, useMemo, useState } from "react";
import { listConnections } from "./api";
import type { Connection, Folder } from "./types";
import { Sidebar } from "./components/Sidebar";
import { SessionView, EmptyState } from "./components/SessionView";
import { InfoPanel } from "./components/InfoPanel";
import { QuickConnect } from "./components/QuickConnect";
import { ProtocolBadge } from "./components/ProtocolBadge";

export default function App() {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tabs, setTabs] = useState<Connection[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    listConnections().then(setFolders);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const all = useMemo(() => folders.flatMap((f) => f.connections), [folders]);
  const active = tabs.find((t) => t.id === activeId);

  const open = (c: Connection) => {
    setTabs((t) => (t.some((x) => x.id === c.id) ? t : [...t, c]));
    setActiveId(c.id);
    setPaletteOpen(false);
  };

  const close = (id: string) => {
    setTabs((t) => {
      const i = t.findIndex((x) => x.id === id);
      const next = t.filter((x) => x.id !== id);
      if (id === activeId) setActiveId(next[Math.max(0, i - 1)]?.id);
      return next;
    });
  };

  return (
    <div className="app">
      <header className="titlebar">
        <div className="brand">
          <span className="logo">L</span>LoggedIn
        </div>
        <button className="quick" onClick={() => setPaletteOpen(true)}>
          ⚡ Connexion rapide…<kbd>Ctrl K</kbd>
        </button>
        <span />
      </header>

      <div className="body">
        <nav className="rail">
          <button className="rail-btn on" title="Connexions">⌂</button>
          <button className="rail-btn" title="Coffre d'identifiants">🔑</button>
          <button className="rail-btn" title="Historique">⟳</button>
          <button className="rail-btn bottom" title="Paramètres">⚙</button>
        </nav>

        <Sidebar folders={folders} selectedId={activeId} openIds={new Set(tabs.map((t) => t.id))} onOpen={open} />

        <main className="workspace">
          <div className="tabs">
            {tabs.map((t) => (
              <div key={t.id} className={`tab${t.id === activeId ? " active" : ""}`} onClick={() => setActiveId(t.id)}>
                <ProtocolBadge protocol={t.protocol} />
                {t.name}
                <button
                  className="tab-close"
                  title="Fermer"
                  onClick={(e) => {
                    e.stopPropagation();
                    close(t.id);
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
            <button className="tab add" title="Connexion rapide" onClick={() => setPaletteOpen(true)}>＋</button>
          </div>
          <div className="content">
            {active ? <SessionView connection={active} /> : <EmptyState />}
            {active && <InfoPanel connection={active} />}
          </div>
        </main>
      </div>

      <footer className="statusbar">
        <span><span className="dot" />Coffre : non configuré</span>
        <span>{tabs.length} onglet{tabs.length > 1 ? "s" : ""} ouvert{tabs.length > 1 ? "s" : ""}</span>
        <span>{all.length} connexions</span>
        <span className="right">LoggedIn v0.1.0</span>
      </footer>

      {paletteOpen && <QuickConnect connections={all} onPick={open} onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}
