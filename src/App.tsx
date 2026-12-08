import { KeyRound, Lock, Network, Plus, Search, Settings2, Vault, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage, loadSettings, storeSettings } from "./api";
import type { Connection, Folder, Settings, VaultStatus } from "./types";
import { Sidebar } from "./components/Sidebar";
import { SessionView, EmptyState } from "./components/SessionView";
import { InfoPanel } from "./components/InfoPanel";
import { QuickConnect } from "./components/QuickConnect";
import { ProtocolBadge } from "./components/ProtocolBadge";
import { VaultGate } from "./components/VaultGate";
import { ConnectionDialog } from "./components/ConnectionDialog";
import { FolderDialog } from "./components/FolderDialog";
import { VaultPanel } from "./components/VaultPanel";
import { CredentialsDialog } from "./components/CredentialsDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import { Logo } from "./components/Logo";

const TABS_KEY = "loggedin.tabs";
const RECENTS_KEY = "loggedin.recents";

type Dialog =
  | { kind: "connection"; connection?: Connection; folderId?: string }
  | { kind: "folder"; folder?: Folder }
  | { kind: "vault" }
  | { kind: "credentials" }
  | { kind: "settings" }
  | null;

export default function App() {
  const [status, setStatus] = useState<VaultStatus>();
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tabIds, setTabIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState<string>();
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [showInfo, setShowInfo] = useState(() => loadSettings().showInfoPanel);
  /** Demandes de connexion par onglet (double-clic, connexion rapide). */
  const [startSignals, setStartSignals] = useState<Record<string, number>>({});
  /** État des sessions, pour confirmer la fermeture d'un onglet connecté. */
  const live = useRef<Record<string, string>>({});
  const lastActivity = useRef(0);

  const updateSettings = (s: Settings) => {
    setSettings(s);
    storeSettings(s);
  };

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(undefined), 4000);
  }, []);

  const refresh = useCallback(() => api.list().then(setFolders).catch((e) => notify(errorMessage(e))), [notify]);

  useEffect(() => {
    api.status().then(setStatus);
  }, []);

  useEffect(() => {
    if (!status?.unlocked) return;
    refresh().then(() => {
      // Rouvre les onglets de la dernière fois (sans se reconnecter).
      if (!loadSettings().restoreTabs) return;
      const saved: string[] = JSON.parse(localStorage.getItem(TABS_KEY) ?? "[]");
      setTabIds((current) => (current.length ? current : saved));
      setActiveId((a) => a ?? saved[0]);
    });
  }, [status?.unlocked, refresh]);

  // Mémorise les onglets ouverts (uniquement leurs identifiants).
  useEffect(() => {
    if (status?.unlocked && folders.length) localStorage.setItem(TABS_KEY, JSON.stringify(tabIds.filter((id) => folders.some((f) => f.connections.some((c) => c.id === id)))));
  }, [tabIds, folders, status?.unlocked]);

  // Thème, couleur d'accent et taille de l'interface.
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const light = settings.theme === "light" || (settings.theme === "system" && media.matches);
      root.dataset.theme = light ? "light" : "dark";
    };
    apply();
    media.addEventListener("change", apply);
    root.style.setProperty("--accent", settings.accent);
    root.style.setProperty("zoom", String(settings.uiScale / 100));
    return () => media.removeEventListener("change", apply);
  }, [settings.theme, settings.accent, settings.uiScale]);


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

  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(RECENTS_KEY) ?? "[]");
    } catch {
      return [];
    }
  });
  const remember = (ids: string[]) =>
    setRecentIds((r) => {
      const next = [...ids.slice().reverse(), ...r.filter((x) => !ids.includes(x))].slice(0, 10);
      localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
      return next;
    });

  const connect = (c: Connection) => {
    setStartSignals((s) => ({ ...s, [c.id]: (s[c.id] ?? 0) + 1 }));
    open(c);
  };

  /** Ouvre un onglet par connexion du dossier et les connecte toutes. */
  const connectAll = (f: Folder) => {
    const ids = f.connections.map((c) => c.id);
    setStartSignals((s) => Object.fromEntries([...Object.entries(s), ...ids.map((id) => [id, (s[id] ?? 0) + 1])]));
    setTabIds((t) => [...t, ...ids.filter((id) => !t.includes(id))]);
    setActiveId(ids[0]);
  };

  const toggleFavorite = async (c: Connection) => {
    try {
      await api.setFavorite(c.id, !c.favorite);
      refresh();
    } catch (e) {
      notify(errorMessage(e));
    }
  };

  const moveConnection = async (id: string, folderId: string, beforeId?: string) => {
    try {
      await api.moveConnection(id, folderId, beforeId);
      refresh();
    } catch (e) {
      notify(errorMessage(e));
    }
  };

  const close = (id: string, force = false) => {
    const state = live.current[id];
    if (!force && settings.confirmCloseSession && (state === "connected" || state === "connecting")) {
      const name = byId.get(id)?.name;
      if (!window.confirm(`Fermer la session ouverte sur « ${name} » ?`)) return;
    }
    delete live.current[id];
    const i = tabIds.indexOf(id);
    const next = tabIds.filter((x) => x !== id);
    setTabIds(next);
    if (id === activeId) setActiveId(next[Math.max(0, i - 1)]);
  };

  const lock = useCallback(async () => {
    await api.lock();
    setDialog(null);
    setFolders([]);
    setTabIds([]);
    setActiveId(undefined);
    live.current = {};
    setStatus({ exists: true, unlocked: false });
  }, []);

  // Verrouillage automatique après inactivité.
  useEffect(() => {
    if (!status?.unlocked || settings.autoLockMinutes === 0) return;
    const touch = () => (lastActivity.current = Date.now());
    const events = ["mousemove", "mousedown", "keydown", "wheel"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    touch();
    const timer = setInterval(() => {
      if (Date.now() - lastActivity.current > settings.autoLockMinutes * 60_000) {
        lock();
        notify("Coffre verrouillé automatiquement après inactivité.");
      }
    }, 10_000);
    return () => {
      clearInterval(timer);
      events.forEach((e) => window.removeEventListener(e, touch));
    };
  }, [status?.unlocked, settings.autoLockMinutes, lock, notify]);

  // Verrouillage quand la fenêtre est réduite.
  useEffect(() => {
    if (!status?.unlocked || !settings.lockOnMinimize) return;
    const onHide = () => document.visibilityState === "hidden" && lock();
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [status?.unlocked, settings.lockOnMinimize, lock]);

  // Raccourcis clavier.
  useEffect(() => {
    if (!status?.unlocked) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      // Dans un terminal, Ctrl+K/L/W appartiennent au shell : il faut ajouter Maj.
      const inTerminal = (e.target as Element | null)?.closest?.(".terminal");
      if (inTerminal && !e.shiftKey && k !== "tab") return;
      if (k === "k") setPaletteOpen((o) => !o);
      else if (k === "l") lock();
      else if (k === "w" && activeId) close(activeId);
      else if (k === "tab" && tabIds.length > 1) {
        const i = tabIds.indexOf(activeId ?? "");
        setActiveId(tabIds[(i + (e.shiftKey ? tabIds.length - 1 : 1)) % tabIds.length]);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const deleteConnection = async (c: Connection) => {
    try {
      await api.deleteConnection(c.id);
      close(c.id, true);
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
          <Logo size={22} />LoggedIn
        </div>
        <button className="quick" onClick={() => setPaletteOpen(true)}>
          <Search size={14} /> Connexion rapide…<kbd>Ctrl K</kbd>
        </button>
        <span />
      </header>

      <div className="body">
        <nav className="rail">
          <button className="rail-btn on" title="Connexions"><Network size={19} /></button>
          <button className="rail-btn" title="Coffre : import, export, verrouillage" onClick={() => setDialog({ kind: "vault" })}><Vault size={19} /></button>
          <button className="rail-btn" title="Identifiants partagés" onClick={() => setDialog({ kind: "credentials" })}><KeyRound size={19} /></button>
          <button className="rail-btn" title="Verrouiller le coffre" onClick={lock}><Lock size={19} /></button>
          <button className="rail-btn bottom" title="Paramètres" onClick={() => setDialog({ kind: "settings" })}><Settings2 size={19} /></button>
        </nav>

        <Sidebar
          folders={folders}
          selectedId={activeId}
          openIds={new Set(tabIds)}
          recentIds={recentIds}
          onOpen={open}
          onConnect={connect}
          onConnectAll={connectAll}
          onToggleFavorite={toggleFavorite}
          onMove={moveConnection}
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
                  <X size={13} />
                </button>
              </div>
            ))}
            <button className="tab add" title="Connexion rapide" onClick={() => setPaletteOpen(true)}><Plus size={15} /></button>
            {active && (
              <button className={`info-toggle${showInfo ? " on" : ""}`} title="Afficher / masquer le panneau d'informations" onClick={() => setShowInfo((v) => !v)}>
                ⓘ
              </button>
            )}
          </div>
          <div className="content">
            {tabs.map((t) => (
              <SessionView
                key={t.id}
                connection={t}
                active={t.id === activeId}
                startSignal={startSignals[t.id] ?? 0}
                settings={settings}
                onStatus={(st) => (live.current[t.id] = st)}
                onConnected={() => {
                  remember([t.id]);
                  if (!t.fingerprint && t.protocol !== "vnc") refresh();
                }}
              />
            ))}
            {!active && <EmptyState empty={all.length === 0} onAdd={() => setDialog({ kind: "connection" })} onImport={() => setDialog({ kind: "vault" })} />}
            {active && showInfo && (
              <InfoPanel
                connection={active}
                folderName={activeFolder?.name}
                onEdit={() => setDialog({ kind: "connection", connection: active, folderId: activeFolder?.id })}
                onDelete={() => deleteConnection(active)}
                onForgetFingerprint={async () => {
                  await api.forgetFingerprint(active.id);
                  await refresh();
                  notify("Empreinte oubliée : la prochaine connexion mémorisera la nouvelle.");
                }}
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
        <span className="right">LoggedIn v0.5.0</span>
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
      {dialog?.kind === "credentials" && <CredentialsDialog onClose={() => setDialog(null)} onChanged={refresh} notify={notify} />}
      {dialog?.kind === "settings" && <SettingsDialog settings={settings} onChange={updateSettings} onClose={() => setDialog(null)} notify={notify} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
