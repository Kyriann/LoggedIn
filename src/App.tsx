import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorMessage } from "./api";
import type { Connection, Folder, VaultStatus } from "./types";
import { Sidebar } from "./components/Sidebar";
import { SessionView, EmptyState } from "./components/SessionView";
import { InfoPanel } from "./components/InfoPanel";
import { QuickConnect } from "./components/QuickConnect";
import { ProtocolBadge } from "./components/ProtocolBadge";
import { VaultGate } from "./components/VaultGate";
import { ConnectionDialog } from "./components/ConnectionDialog";
import { FolderDialog } from "./components/FolderDialog";
import { VaultPanel } from "./components/VaultPanel";

type Dialog =
  | { kind: "connection"; connection?: Connection; folderId?: string }
  | { kind: "folder"; folder?: Folder }
  | { kind: "vault" }
  | null;

export default function App() {
  const [status, setStatus] = useState<VaultStatus>();
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tabIds, setTabIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState<string>();

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(undefined), 4000);
  }, []);

  const refresh = useCallback(() => api.list().then(setFolders).catch((e) => notify(errorMessage(e))), [notify]);

  useEffect(() => {
    api.status().then(setStatus);
  }, []);

  useEffect(() => {
    if (status?.unlocked) refresh();
  }, [status?.unlocked, refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && status?.unlocked) {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [status?.unlocked]);

  const all = useMemo(() => folders.flatMap((f) => f.connections), [folders]);
  const byId = useMemo(() => new Map(all.map((c) => [c.id, c])), [all]);
  const tabs = tabIds.map((id) => byId.get(id)).filter((c): c is Connection => !!c);
  const active = activeId ? byId.get(activeId) : undefined;
  const activeFolder = folders.find((f) => f.connections.some((c) => c.id === activeId));

  const open = (c: Connection) => {
    setTabIds((t) => (t.includes(c.id) ? t : [...t, c.id]));
    setActiveId(c.id);
    setPaletteOpen(false);
  };

  const close = (id: string) => {
    const i = tabIds.indexOf(id);
    const next = tabIds.filter((x) => x !== id);
    setTabIds(next);
    if (id === activeId) setActiveId(next[Math.max(0, i - 1)]);
  };

  const lock = async () => {
    await api.lock();
    setDialog(null);
    setFolders([]);
    setTabIds([]);
    setActiveId(undefined);
    setStatus({ exists: true, unlocked: false });
  };

  const deleteConnection = async (c: Connection) => {
    try {
      await api.deleteConnection(c.id);
      close(c.id);
      await refresh();
      notify(`« ${c.name} » supprimée.`);
    } catch (e) {
      notify(errorMessage(e));
    }
  };

  const deleteFolder = async (f: Folder) => {
    try {
      await api.deleteFolder(f.id);
      await refresh();
      notify(`Dossier « ${f.name} » supprimé.`);
    } catch (e) {
      notify(errorMessage(e));
    }
  };

  const saved = (msg: string) => () => {
    setDialog(null);
    refresh();
    notify(msg);
  };

  if (!status) return <div className="app" />;
  if (!status.unlocked) {
    return <VaultGate exists={status.exists} onUnlocked={() => setStatus({ exists: true, unlocked: true })} />;
  }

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
          <button className="rail-btn" title="Coffre : import, export, verrouillage" onClick={() => setDialog({ kind: "vault" })}>🔑</button>
          <button className="rail-btn" title="Verrouiller le coffre" onClick={lock}>🔒</button>
          <button className="rail-btn bottom" title="Paramètres">⚙</button>
        </nav>

        <Sidebar
          folders={folders}
          selectedId={activeId}
          openIds={new Set(tabIds)}
          onOpen={open}
          onNewConnection={(folderId) => setDialog({ kind: "connection", folderId })}
          onNewFolder={() => setDialog({ kind: "folder" })}
          onRenameFolder={(folder) => setDialog({ kind: "folder", folder })}
          onDeleteFolder={deleteFolder}
        />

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
            {active ? <SessionView connection={active} /> : <EmptyState empty={all.length === 0} onAdd={() => setDialog({ kind: "connection" })} onImport={() => setDialog({ kind: "vault" })} />}
            {active && (
              <InfoPanel
                connection={active}
                folderName={activeFolder?.name}
                onEdit={() => setDialog({ kind: "connection", connection: active, folderId: activeFolder?.id })}
                onDelete={() => deleteConnection(active)}
              />
            )}
          </div>
        </main>
      </div>

      <footer className="statusbar">
        <button className="status-btn" onClick={() => setDialog({ kind: "vault" })}>
          <span className="dot" />Coffre déverrouillé
        </button>
        <span>{tabs.length} onglet{tabs.length > 1 ? "s" : ""} ouvert{tabs.length > 1 ? "s" : ""}</span>
        <span>{all.length} connexion{all.length > 1 ? "s" : ""}</span>
        <span className="right">LoggedIn v0.2.0</span>
      </footer>

      {paletteOpen && <QuickConnect connections={all} onPick={open} onClose={() => setPaletteOpen(false)} />}
      {dialog?.kind === "connection" && (
        <ConnectionDialog
          folders={folders}
          connection={dialog.connection}
          folderId={dialog.folderId}
          onClose={() => setDialog(null)}
          onSaved={saved(dialog.connection ? "Connexion enregistrée." : "Connexion ajoutée.")}
        />
      )}
      {dialog?.kind === "folder" && (
        <FolderDialog folder={dialog.folder} onClose={() => setDialog(null)} onSaved={saved(dialog.folder ? "Dossier renommé." : "Dossier créé.")} />
      )}
      {dialog?.kind === "vault" && (
        <VaultPanel connectionCount={all.length} onClose={() => setDialog(null)} onChanged={refresh} onLock={lock} notify={notify} />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
