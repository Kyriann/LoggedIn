import { AppWindow, Camera, ChevronLeft, ChevronRight, Columns2, SquareCode, CopyPlus, FolderOpen, Radar, RadioTower, Download, History, Star, KeyRound, Lock, Network, Plus, Search, Settings2, Vault, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clampPanel, INFO_PANEL, loadPanelWidth, storePanelWidth, TREE_PANEL } from "./panelWidth";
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
import { folderPath } from "./folders";
import { VaultPanel } from "./components/VaultPanel";
import { CredentialsDialog } from "./components/CredentialsDialog";
import { SnippetsDialog } from "./components/SnippetsDialog";
import { HistoryDialog } from "./components/HistoryDialog";
import { DiscoverDialog } from "./components/DiscoverDialog";
import { APP_VERSION, checkForUpdate, shouldPromptUpdate, updateInterval, type UpdateInfo } from "./updater";
import { UpdateDialog } from "./components/UpdateDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import { Logo } from "./components/Logo";
import { Tour } from "./components/Tour";
import { tourSteps } from "./tour";
import { tr } from "./i18n";
import { broadcast, useBroadcast } from "./broadcast";
import { captureSession, hasCapturer, onCapturersChange } from "./capture";
import { allowsSeveralSessions, connIdOf, newTabId, tabLabel } from "./tabs";

const TABS_KEY = "loggedin.tabs";
/** Fenêtre détachée : une seule connexion, sans barre latérale. */
const DETACHED = new URLSearchParams(window.location.search).get("detached");
const RECENTS_KEY = "loggedin.recents";

type Dialog =
  | { kind: "connection"; connection?: Connection; folderId?: string }
  | { kind: "folder"; folder?: Folder; parentId?: string }
  | { kind: "vault" }
  | { kind: "credentials" }
  | { kind: "snippets" }
  | { kind: "history" }
  | { kind: "discover" }
  | { kind: "settings" }
  | null;

const TREE_KEY = "loggedin.showTree";
const TREE_COLLAPSED_KEY = "loggedin.treeCollapsed";
const INFO_COLLAPSED_KEY = "loggedin.infoCollapsed";
const TOUR_KEY = "loggedin.tourDone";

export default function App() {
  const [status, setStatus] = useState<VaultStatus>();
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tabIds, setTabIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string>();
  /** Connexion sélectionnée dans l'arbre (un clic) : affichée dans le panneau, sans ouvrir d'onglet. */
  const [selectedId, setSelectedId] = useState<string>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState<string>();
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [tourOpen, setTourOpen] = useState(() => !DETACHED && localStorage.getItem(TOUR_KEY) !== "1");
  const [tourGhost, setTourGhost] = useState<string>();
  const ghost = (name: string) => `tour-anchor tour-anchor-${name}${tourGhost === `anchor-${name}` ? " show" : ""}`;
  const [showInfo, setShowInfo] = useState(() => loadSettings().showInfoPanel);
  /** Arbre des connexions (barre de gauche) affiché ou masqué, mémorisé entre deux lancements. */
  const [showTree, setShowTree] = useState(() => localStorage.getItem(TREE_KEY) !== "0");
  useEffect(() => localStorage.setItem(TREE_KEY, showTree ? "1" : "0"), [showTree]);
  /** Arbre replié en icônes (poignée sur son bord droit), mémorisé entre deux lancements. */
  const [treeCollapsed, setTreeCollapsed] = useState(() => localStorage.getItem(TREE_COLLAPSED_KEY) === "1");
  useEffect(() => localStorage.setItem(TREE_COLLAPSED_KEY, treeCollapsed ? "1" : "0"), [treeCollapsed]);
  /** Fiche de connexion repliée en icônes (poignée sur son bord gauche), mémorisée elle aussi. */
  const [infoCollapsed, setInfoCollapsed] = useState(() => localStorage.getItem(INFO_COLLAPSED_KEY) === "1");
  useEffect(() => localStorage.setItem(INFO_COLLAPSED_KEY, infoCollapsed ? "1" : "0"), [infoCollapsed]);
  /** Largeur de l'arbre et de la fiche (glisser leur bord), mémorisées entre deux lancements. */
  const [treeWidth, setTreeWidth] = useState(() => loadPanelWidth(TREE_PANEL));
  const [infoWidth, setInfoWidth] = useState(() => loadPanelWidth(INFO_PANEL));
  useEffect(() => {
    const t = setTimeout(() => storePanelWidth(TREE_PANEL, treeWidth), 200);
    return () => clearTimeout(t);
  }, [treeWidth]);
  useEffect(() => {
    const t = setTimeout(() => storePanelWidth(INFO_PANEL, infoWidth), 200);
    return () => clearTimeout(t);
  }, [infoWidth]);
  // Fenêtre réduite : les panneaux ne dépassent pas leur part de la largeur, sans
  // oublier la largeur choisie (elle revient quand la fenêtre est agrandie).
  const [viewport, setViewport] = useState(() => window.innerWidth);
  useEffect(() => {
    const fit = () => setViewport(window.innerWidth);
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const shownTreeWidth = clampPanel(TREE_PANEL, treeWidth, viewport);
  const shownInfoWidth = clampPanel(INFO_PANEL, infoWidth, viewport);
  /** Demandes de connexion par onglet (double-clic, connexion rapide). */
  const [snippetsVersion, setSnippetsVersion] = useState(0);
  /** Emplacement des boutons Snippets et Fichiers de la session affichée, dans la barre des onglets. */
  const [toolsSlot, setToolsSlot] = useState<HTMLElement | null>(null);
  const [availability, setAvailability] = useState<Record<string, number | null>>({});
  const [splitId, setSplitId] = useState<string>();
  /** Menu du clic droit sur un onglet. */
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number }>();
  const bc = useBroadcast();
  const [focusedPane, setFocusedPane] = useState<"main" | "split">("main");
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

  // Le bouton de capture suit les sessions qui peuvent être capturées.
  const [, setCaptureVersion] = useState(0);
  useEffect(() => onCapturersChange(() => setCaptureVersion((v) => v + 1)), []);

  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updating, setUpdating] = useState<number | null | undefined>(undefined);
  /** Fenêtre « mise à jour disponible » : "startup" au lancement, "later" pour une version trouvée en cours de session. */
  const [updatePrompt, setUpdatePrompt] = useState<false | "startup" | "later">(false);
  /** Version repoussée avec « Plus tard » : les vérifications suivantes ne la reproposent pas. */
  const dismissedUpdate = useRef<string | undefined>(undefined);
  /** Version trouvée en cours de session, proposée dès que l'utilisateur fait une pause. */
  const [pendingUpdate, setPendingUpdate] = useState(false);
  const updateBusy = useRef(false);
  const onUpdateFound = useCallback((u: UpdateInfo | null, startup: boolean) => {
    // Pendant un téléchargement, on ne remplace pas la version en cours d'installation.
    if (!u || updateBusy.current) return;
    setUpdate(u);
    if (u.version === dismissedUpdate.current) return;
    if (startup) setUpdatePrompt("startup");
    else setPendingUpdate(true);
  }, []);
  useEffect(() => {
    if (!settings.autoUpdate || DETACHED) return;
    // Vérification discrète quelques secondes après le lancement.
    const t = setTimeout(() => checkForUpdate().then((u) => onUpdateFound(u, true)).catch(() => {}), 4000);
    return () => clearTimeout(t);
  }, [settings.autoUpdate, onUpdateFound]);
  useEffect(() => {
    // Puis toutes les X minutes (réglage), tant que l'application reste ouverte.
    const minutes = updateInterval(settings.updateCheckMinutes);
    if (!settings.autoUpdate || DETACHED || minutes === 0) return;
    const t = setInterval(() => checkForUpdate().then((u) => onUpdateFound(u, false)).catch(() => {}), minutes * 60_000);
    return () => clearInterval(t);
  }, [settings.autoUpdate, settings.updateCheckMinutes, onUpdateFound]);
  const installUpdate = async () => {
    if (!update) return;
    updateBusy.current = true;
    if (update.portable) {
      setUpdatePrompt(false);
      updateBusy.current = false;
      update.install(() => {}).catch((e) => notify(tr("Mise à jour impossible : {e}", { e: errorMessage(e) })));
      return;
    }
    setUpdating(null);
    try {
      await update.install(setUpdating);
    } catch (e) {
      updateBusy.current = false;
      setUpdating(undefined);
      setUpdatePrompt(false);
      notify(tr("Mise à jour impossible : {e}", { e: errorMessage(e) }));
    }
  };

  // Version trouvée en cours de session : on attend que l'utilisateur fasse une pause
  // (aucune autre fenêtre ouverte, ni clavier ni souris depuis 30 s) pour ne pas couper une frappe.
  const promptBusy = useRef(false);
  useEffect(() => {
    promptBusy.current = !!dialog || paletteOpen || tourOpen || !!updatePrompt || updating !== undefined;
  });
  useEffect(() => {
    if (!pendingUpdate) return;
    let last = Date.now();
    const touch = () => (last = Date.now());
    const events = ["mousemove", "mousedown", "keydown", "wheel"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    // Sous Windows, les frappes dans une session RDP ne passent pas par la page.
    const offRdp = api.onRdpActivity(touch);
    const timer = setInterval(() => {
      if (!update || update.version === dismissedUpdate.current) return setPendingUpdate(false);
      if (shouldPromptUpdate({ found: update.version, dismissed: dismissedUpdate.current, busy: promptBusy.current, idleMs: Date.now() - last })) {
        setPendingUpdate(false);
        setUpdatePrompt("later");
      }
    }, 5_000);
    return () => {
      clearInterval(timer);
      offRdp();
      events.forEach((e) => window.removeEventListener(e, touch));
    };
  }, [pendingUpdate, update]);

  const refresh = useCallback(() => api.list().then(setFolders).catch((e) => notify(errorMessage(e))), [notify]);

  useEffect(() => {
    api.status().then(setStatus);
  }, []);

  useEffect(() => {
    if (!status?.unlocked) return;
    refresh().then(() => {
      if (DETACHED) {
        setTabIds((t) => (t.length ? t : [DETACHED]));
        setActiveId((a) => a ?? DETACHED);
        setStartSignals((s) => (s[DETACHED] ? s : { ...s, [DETACHED]: 1 }));
        return;
      }
      // Rouvre les onglets de la dernière fois (sans se reconnecter).
      if (!loadSettings().restoreTabs) return;
      const saved: string[] = JSON.parse(localStorage.getItem(TABS_KEY) ?? "[]");
      setTabIds((current) => (current.length ? current : saved));
      setActiveId((a) => a ?? saved[0]);
    });
  }, [status?.unlocked, refresh]);

  // Mémorise les onglets ouverts (uniquement leurs identifiants).
  useEffect(() => {
    if (status?.unlocked && folders.length && !DETACHED) localStorage.setItem(TABS_KEY, JSON.stringify(tabIds.filter((id) => folders.some((f) => f.connections.some((c) => c.id === connIdOf(id))))));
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
  /** Onglets ouverts : plusieurs peuvent viser la même connexion (2e session SSH). */
  const tabs = tabIds.flatMap((id) => {
    const conn = byId.get(connIdOf(id));
    return conn ? [{ id, conn }] : [];
  });
  const active = activeId ? byId.get(connIdOf(activeId)) : undefined;
  const infoConn = (selectedId ? byId.get(selectedId) : undefined) ?? active;
  /** Session capturée : celle qui a le focus en vue partagée, sinon l'onglet actif. */
  const captureTab = splitId && focusedPane === "split" ? splitId : activeId;
  const captureConn = captureTab ? byId.get(connIdOf(captureTab)) : undefined;
  const capture = async () => {
    if (!captureConn || !captureTab) return;
    try {
      const r = await captureSession(captureTab, tabLabel(captureConn.name, captureTab));
      if (!r) return notify(tr("Rien à capturer pour l'instant."));
      const dir = r.path.replace(/[\\/][^\\/]*$/, "");
      notify(r.copied ? tr("Capture enregistrée dans {dir} et copiée dans le presse-papiers.", { dir }) : tr("Capture enregistrée dans {dir}.", { dir }));
    } catch (e) {
      notify(tr("Capture impossible : {e}", { e: errorMessage(e) }));
    }
  };
  const infoFolder = folders.find((f) => f.connections.some((c) => c.id === infoConn?.id));

  const open = (c: Connection) => {
    setTabIds((t) => (t.includes(c.id) ? t : [...t, c.id]));
    setActiveId(c.id);
    setSelectedId(c.id);
    setPaletteOpen(false);
  };
  /** Un clic dans l'arbre : sélectionne (et affiche l'onglet s'il est déjà ouvert). */
  const select = (c: Connection) => {
    setSelectedId(c.id);
    if (tabIds.includes(c.id)) setActiveId(c.id);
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

  /**
   * Ouvre une session de plus vers la même machine (SSH, Telnet), dans son propre
   * onglet ; avec `beside`, elle s'affiche en vue partagée à côté de cet onglet.
   */
  const connectAgain = (c: Connection, beside?: string) => {
    if (!allowsSeveralSessions(c.protocol)) return connect(c);
    const id = newTabId(c.id, tabIds);
    setStartSignals((s) => ({ ...s, [id]: 1 }));
    setTabIds((t) => (t.includes(id) ? t : [...t, id]));
    setSelectedId(c.id);
    setPaletteOpen(false);
    if (beside && beside !== id) {
      setActiveId(beside);
      setSplitId(id);
      setFocusedPane("split");
    } else setActiveId(id);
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

  const moveConnection = async (ids: string[], folderId: string, beforeId?: string) => {
    try {
      // Une à une, dans l'ordre : chacune se place avant la même connexion (ou à la fin), l'ordre est conservé.
      for (const id of ids) await api.moveConnection(id, folderId, beforeId);
    } catch (e) {
      notify(errorMessage(e));
    }
    refresh();
  };

  const close = (id: string, force = false) => {
    const state = live.current[id];
    if (!force && settings.confirmCloseSession && (state === "connected" || state === "connecting")) {
      const name = byId.get(connIdOf(id))?.name;
      if (!window.confirm(tr("Fermer la session ouverte sur « {name} » ?", { name: name ? tabLabel(name, id) : "" }))) return;
    }
    delete live.current[id];
    if (id === splitId) setSplitId(undefined);
    const i = tabIds.indexOf(id);
    const next = tabIds.filter((x) => x !== id);
    setTabIds(next);
    if (id === activeId) {
      if (splitId && splitId !== id) {
        setActiveId(splitId);
        setSplitId(undefined);
      } else setActiveId(next[Math.max(0, i - 1)]);
    }
  };

  /** Ferme d'un coup tous les onglets de ces connexions (connexions supprimées). */
  const closeConnections = (connIds: string[]) => {
    const gone = (id: string) => connIds.includes(connIdOf(id));
    tabIds.filter(gone).forEach((id) => delete live.current[id]);
    const next = tabIds.filter((id) => !gone(id));
    setTabIds(next);
    const splitAlive = splitId && !gone(splitId) ? splitId : undefined;
    if (activeId && gone(activeId)) {
      setActiveId(splitAlive ?? next[next.length - 1]);
      setSplitId(undefined);
    } else if (!splitAlive) setSplitId(undefined);
  };

  // Le menu d'un onglet se ferme au clic ailleurs, à Échap ou si la fenêtre perd le focus.
  useEffect(() => {
    if (!tabMenu) return;
    const shut = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "mousedown" && (e.target as HTMLElement).closest?.(".tab-menu")) return;
      setTabMenu(undefined);
    };
    window.addEventListener("mousedown", shut, true);
    window.addEventListener("keydown", shut, true);
    window.addEventListener("blur", shut);
    return () => {
      window.removeEventListener("mousedown", shut, true);
      window.removeEventListener("keydown", shut, true);
      window.removeEventListener("blur", shut);
    };
  }, [tabMenu]);
  const menuTab = tabMenu && tabs.find((t) => t.id === tabMenu.id);

  const lockedLocally = useCallback(() => {
    setDialog(null);
    setFolders([]);
    setTabIds([]);
    setActiveId(undefined);
    live.current = {};
    setStatus({ exists: true, unlocked: false });
  }, []);
  // Verrouillé depuis une autre fenêtre : celle-ci se verrouille aussi.
  useEffect(() => api.onVaultLocked(lockedLocally), [lockedLocally]);

  /** Déplace un onglet (glisser-déposer) avant l'onglet `beforeId`. */
  const moveTab = (id: string, beforeId: string) =>
    setTabIds((t) => {
      if (id === beforeId) return t;
      const rest = t.filter((x) => x !== id);
      const i = rest.indexOf(beforeId);
      const at = t.indexOf(id) < t.indexOf(beforeId) ? i + 1 : i;
      rest.splice(at, 0, id);
      return rest;
    });
  /** Ouvre l'onglet dans sa propre fenêtre et le ferme ici. */
  const detach = async (id: string) => {
    try {
      await api.detachTab(connIdOf(id));
      close(id, true);
    } catch (e) {
      notify(errorMessage(e));
    }
  };
  // Barre d'onglets : quand elle déborde (fenêtre étroite), elle défile
  // à la molette ou avec les flèches, sans barre de défilement qui rogne les
  // onglets, et les boutons d'action restent toujours visibles à droite.
  const tabsStrip = useRef<HTMLDivElement>(null);
  const [tabsOverflow, setTabsOverflow] = useState(false);
  useEffect(() => {
    const strip = tabsStrip.current;
    if (!strip) return;
    const measure = () => setTabsOverflow(strip.scrollWidth > strip.clientWidth + 1);
    const onWheel = (e: WheelEvent) => {
      if (strip.scrollWidth <= strip.clientWidth) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!delta) return;
      e.preventDefault();
      strip.scrollLeft += delta;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    strip.addEventListener("wheel", onWheel, { passive: false });
    measure();
    return () => {
      observer.disconnect();
      strip.removeEventListener("wheel", onWheel);
    };
  }, [status?.unlocked]);
  useEffect(() => {
    const strip = tabsStrip.current;
    if (strip) setTabsOverflow(strip.scrollWidth > strip.clientWidth + 1);
  }, [tabIds]);
  useEffect(() => {
    const strip = tabsStrip.current;
    const el = activeId ? strip?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`) : null;
    if (!strip || !el) return;
    // Amène l'onglet actif dans la partie visible, sans faire défiler la page.
    if (el.offsetLeft < strip.scrollLeft) strip.scrollLeft = el.offsetLeft - 8;
    else if (el.offsetLeft + el.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = el.offsetLeft + el.offsetWidth - strip.clientWidth + 8;
  }, [activeId, tabIds, tabsOverflow]);
  const scrollTabs = (dir: 1 | -1) => tabsStrip.current?.scrollBy({ left: dir * Math.max(160, tabsStrip.current.clientWidth * 0.6), behavior: "smooth" });

  /**
   * Vue partagée par glisser-déposer : un onglet ou une connexion de l'arbre lâché
   * sur la moitié gauche ou droite de l'espace de travail s'y affiche.
   */
  const contentRef = useRef<HTMLDivElement>(null);
  const [dropZone, setDropZone] = useState<{ side: "left" | "right"; width: number }>();
  const dropZoneRef = useRef<typeof dropZone>(undefined);
  const hoverWorkspace = (x: number, y: number) => {
    const box = contentRef.current?.getBoundingClientRect();
    const info = contentRef.current?.querySelector<HTMLElement>(":scope > .info-wrap, :scope > .info")?.getBoundingClientRect().width ?? 0;
    const width = box ? box.width - info : 0;
    const inside = !!box && width > 0 && x >= box.left && x < box.left + width && y >= box.top && y < box.bottom;
    const next = inside ? { side: (x < box!.left + width / 2 ? "left" : "right") as "left" | "right", width } : undefined;
    if (next?.side !== dropZoneRef.current?.side || next?.width !== dropZoneRef.current?.width) setDropZone(next);
    dropZoneRef.current = next;
  };
  /** Termine le glisser : renvoie le côté visé (ou rien) et efface les zones. */
  const endWorkspaceDrag = () => {
    const side = dropZoneRef.current?.side;
    dropZoneRef.current = undefined;
    setDropZone(undefined);
    return side;
  };
  /** Affiche l'onglet `id` à gauche ou à droite, à côté de l'autre session visible. */
  const placeTab = (id: string, side: "left" | "right", ids = tabIds) => {
    const shown = [activeId, splitId].filter((x): x is string => !!x && x !== id && ids.includes(x));
    const other = shown[0] ?? ids.find((x) => x !== id);
    setSelectedId(connIdOf(id));
    if (!other) {
      setActiveId(id);
      setSplitId(undefined);
      return;
    }
    setActiveId(side === "left" ? id : other);
    setSplitId(side === "left" ? other : id);
    setFocusedPane(side === "left" ? "main" : "split");
  };
  /** Connexion de l'arbre lâchée sur l'espace de travail. */
  const dropConnection = (c: Connection, side: "left" | "right") => {
    // Déjà affichée dans l'autre volet : une 2e session (SSH, Telnet) vient à côté.
    const visible = [activeId, splitId].some((x) => x && connIdOf(x) === c.id);
    const id = visible && allowsSeveralSessions(c.protocol) ? newTabId(c.id, tabIds) : (tabIds.find((x) => connIdOf(x) === c.id) ?? c.id);
    const ids = tabIds.includes(id) ? tabIds : [...tabIds, id];
    setTabIds(ids);
    setStartSignals((s) => ({ ...s, [id]: (s[id] ?? 0) + 1 }));
    placeTab(id, side, ids);
  };

  const tabDrag = useRef<{ id: string; x: number; y: number; moved: boolean }>(null);
  const [draggingTab, setDraggingTab] = useState<string>();
  const onTabPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".tab-close")) return;
    tabDrag.current = { id, x: e.clientX, y: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onTabPointerMove = (e: React.PointerEvent) => {
    const d = tabDrag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    d.moved = true;
    setDraggingTab(d.id);
    hoverWorkspace(e.clientX, e.clientY);
    const over = document.elementsFromPoint(e.clientX, e.clientY).find((el) => (el as HTMLElement).dataset?.tabId) as HTMLElement | undefined;
    if (over?.dataset.tabId && over.dataset.tabId !== d.id) moveTab(d.id, over.dataset.tabId);
  };
  const onTabPointerUp = (e: React.PointerEvent) => {
    const d = tabDrag.current;
    tabDrag.current = null;
    setDraggingTab(undefined);
    const side = endWorkspaceDrag();
    if (!d?.moved) return;
    if (side) return placeTab(d.id, side);
    // Relâché hors de la fenêtre : l'onglet part dans une nouvelle fenêtre.
    const outside = e.clientX < 0 || e.clientY < 0 || e.clientX > window.innerWidth || e.clientY > window.innerHeight;
    if (outside && !DETACHED) detach(d.id);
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
    // Sous Windows, les frappes dans une session RDP ne passent pas par la page.
    const offRdp = api.onRdpActivity(touch);
    touch();
    const timer = setInterval(() => {
      if (Date.now() - lastActivity.current > settings.autoLockMinutes * 60_000) {
        lock();
        notify(tr("Coffre verrouillé automatiquement après inactivité."));
      }
    }, 10_000);
    return () => {
      clearInterval(timer);
      offRdp();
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

  // Disponibilité des serveurs (connexion TCP), toutes les minutes.
  useEffect(() => {
    if (!status?.unlocked || !settings.checkAvailability) return setAvailability({});
    let stop = false;
    const run = () => api.checkHosts().then((r) => !stop && setAvailability(r)).catch(() => {});
    run();
    const timer = setInterval(run, 60_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [status?.unlocked, settings.checkAvailability, folders.length, all.length]);

  // Raccourcis clavier.
  useEffect(() => {
    if (!status?.unlocked) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      // Dans un terminal, Ctrl+K/L/W appartiennent au shell : il faut ajouter Maj.
      const inTerminal = (e.target as Element | null)?.closest?.(".terminal");
      if (inTerminal && !e.shiftKey && k !== "tab") return;
      // Ctrl+B sert aussi dans les sessions graphiques (gras sous Word…) : Maj obligatoire dedans.
      const inRemote = (e.target as Element | null)?.closest?.(".rdp, .vnc");
      if (k === "b") {
        if (inRemote && !e.shiftKey) return;
        setShowTree((v) => !v);
      } else if (k === "k") setPaletteOpen((o) => !o);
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
      closeConnections([c.id]);
      await refresh();
      notify(tr("« {name} » supprimée.", { name: c.name }));
    } catch (e) {
      notify(errorMessage(e));
    }
  };

  const deleteConnections = async (cs: Connection[]) => {
    try {
      await api.deleteConnections(cs.map((c) => c.id));
      closeConnections(cs.map((c) => c.id));
      await refresh();
      notify(tr("{n} connexions supprimées.", { n: cs.length }));
    } catch (e) {
      notify(errorMessage(e));
    }
  };

  const moveFolder = async (f: Folder, parentId: string | null, beforeId?: string) => {
    try {
      await api.moveFolder(f.id, parentId, beforeId);
      await refresh();
    } catch (e) {
      notify(errorMessage(e));
    }
  };

  const deleteFolder = async (f: Folder) => {
    try {
      await api.deleteFolder(f.id);
      await refresh();
      notify(tr("Dossier « {name} » supprimé.", { name: f.name }));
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
    <div className={`app${DETACHED ? " detached" : ""}`}>
      <header className="titlebar">
        <div className="brand">
          <Logo size={22} />LoggedIn
        </div>
        <button className="quick" data-tour="quick" onClick={() => setPaletteOpen(true)}>
          <Search size={14} /> {tr("Connexion rapide…")}<kbd>Ctrl K</kbd>
        </button>
        <span />
      </header>

      <div className="body">
        <nav className="rail">
          <button
            className={`rail-btn${showTree ? " on" : ""}`}
            data-tour="tree"
            title={showTree ? tr("Masquer l'arbre des connexions (Ctrl+B)") : tr("Afficher l'arbre des connexions (Ctrl+B)")}
            aria-pressed={showTree}
            onClick={() => setShowTree((v) => !v)}
          >
            <Network size={19} />
          </button>
          <button className="rail-btn" data-tour="vault" title={tr("Coffre : import, export, verrouillage")} onClick={() => setDialog({ kind: "vault" })}><Vault size={19} /></button>
          <button className="rail-btn" data-tour="credentials" title={tr("Identifiants partagés")} onClick={() => setDialog({ kind: "credentials" })}><KeyRound size={19} /></button>
          <button className="rail-btn" data-tour="discover" title={tr("Découvrir des machines : scan du réseau, Active Directory")} onClick={() => setDialog({ kind: "discover" })}><Radar size={19} /></button>
          <button className="rail-btn" data-tour="history" title={tr("Journal des connexions")} onClick={() => setDialog({ kind: "history" })}><History size={19} /></button>
          <button className="rail-btn" data-tour="lock" title={tr("Verrouiller le coffre")} onClick={lock}><Lock size={19} /></button>
          <button className="rail-btn bottom" data-tour="settings" title={tr("Paramètres")} onClick={() => setDialog({ kind: "settings" })}><Settings2 size={19} /></button>
        </nav>

        <Sidebar
          hidden={!showTree}
          width={shownTreeWidth}
          onResize={setTreeWidth}
          collapsed={treeCollapsed}
          onToggleCollapsed={() => setTreeCollapsed((v) => !v)}
          folders={folders}
          selectedId={selectedId ?? activeId}
          openIds={new Set(tabIds.map(connIdOf))}
          recentIds={recentIds}
          availability={availability}
          onOpen={select}
          onConnect={connect}
          onConnectAgain={(c) => connectAgain(c)}
          onWorkspaceHover={hoverWorkspace}
          onWorkspaceDrop={(c) => {
            const side = endWorkspaceDrag();
            if (side) dropConnection(c, side);
            return !!side;
          }}
          onConnectAll={connectAll}
          onToggleFavorite={toggleFavorite}
          onMove={moveConnection}
          onNewConnection={(folderId) => setDialog({ kind: "connection", folderId })}
          onNewFolder={(parentId) => setDialog({ kind: "folder", parentId })}
          onMoveFolder={moveFolder}
          onEditConnection={(c) => setDialog({ kind: "connection", connection: c, folderId: folders.find((f) => f.connections.some((x) => x.id === c.id))?.id })}
          onDeleteConnection={deleteConnection}
          onDeleteConnections={deleteConnections}
          onRenameFolder={(folder) => setDialog({ kind: "folder", folder })}
          onDeleteFolder={deleteFolder}
        />

        <main className="workspace">
          <div className="tabs">
            {tabsOverflow && (
              <button className="tabs-scroll" title={tr("Onglets précédents")} onClick={() => scrollTabs(-1)}>
                <ChevronLeft size={15} />
              </button>
            )}
            <div className="tabs-strip" ref={tabsStrip}>
            {tabs.map((t) => (
              <div
                key={t.id}
                data-tab-id={t.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTabMenu({ id: t.id, x: Math.min(e.clientX, window.innerWidth - 240), y: e.clientY + 4 });
                }}
                className={`tab${t.id === activeId ? " active" : ""}${t.id === splitId ? " active split" : ""}${t.id === draggingTab ? " dragging" : ""}`}
                onPointerDown={(e) => onTabPointerDown(e, t.id)}
                onPointerMove={onTabPointerMove}
                onPointerUp={onTabPointerUp}
                onPointerCancel={onTabPointerUp}
                onAuxClick={(e) => e.button === 1 && close(t.id)}
                onClick={() => {
                  if (draggingTab) return;
                  setSelectedId(t.conn.id);
                  if (splitId && focusedPane === "split" && t.id !== activeId) setSplitId(t.id);
                  else if (t.id !== splitId) setActiveId(t.id);
                }}
              >
                <ProtocolBadge protocol={t.conn.protocol} />
                <span className="tab-name">{tabLabel(t.conn.name, t.id)}</span>
                <button
                  className="tab-close"
                  title={tr("Fermer")}
                  onClick={(e) => {
                    e.stopPropagation();
                    close(t.id);
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            <button className="tab add" title={tr("Connexion rapide")} onClick={() => setPaletteOpen(true)}><Plus size={15} /></button>
            </div>
            {tabsOverflow && (
              <button className="tabs-scroll" title={tr("Onglets suivants")} onClick={() => scrollTabs(1)}>
                <ChevronRight size={15} />
              </button>
            )}
            <div className="tabs-actions">
            {tourOpen && !active && <span className={`${ghost("tabs")}${tourGhost === "anchor-tools" ? " show" : ""}`} data-tour="anchor-tabs"><span className="tour-anchor-tools" data-tour="anchor-tools"><SquareCode size={16} /><FolderOpen size={16} /></span><Camera size={16} /><AppWindow size={16} /><RadioTower size={16} /><Columns2 size={16} /></span>}
            <span className="session-tools-slot" ref={setToolsSlot} />
            {active && (
              <button
                data-tour="capture"
                className="info-toggle capture-toggle"
                disabled={!hasCapturer(captureTab)}
                title={
                  hasCapturer(captureTab)
                    ? tr("Capture d'écran de la session (enregistrée en PNG et copiée dans le presse-papiers)")
                    : captureConn?.protocol === "web"
                      ? tr("Capture d'écran pas encore disponible pour les consoles web")
                      : tr("Capture d'écran disponible une fois la session connectée")
                }
                onClick={capture}
              >
                <Camera size={16} />
              </button>
            )}
            {active && !DETACHED && (
              <button className="info-toggle detach-toggle" title={tr("Détacher l'onglet dans une nouvelle fenêtre (ou glissez-le hors de la fenêtre)")} onClick={() => activeId && detach(activeId)}>
                <AppWindow size={16} />
              </button>
            )}
            {active && (
              <button
                data-tour="broadcast"
                className={`info-toggle broadcast-toggle${bc.enabled ? " on" : ""}`}
                title={bc.enabled ? tr("Saisie simultanée active : envoyée à {n} terminaux", { n: bc.targets }) : tr("Saisie simultanée dans tous les terminaux SSH")}
                onClick={() => broadcast.setEnabled(!bc.enabled)}
              >
                <RadioTower size={16} />
                {bc.enabled && <span className="count">{bc.targets}</span>}
              </button>
            )}
            {active && (
              <button
                data-tour="split"
                className={`info-toggle split-toggle${splitId ? " on" : ""}`}
                title={tr("Vue partagée : deux sessions côte à côte")}
                onClick={() => {
                  if (splitId) return setSplitId(undefined);
                  const other = tabIds.find((id) => id !== activeId);
                  // Un seul onglet SSH : une 2e session vers la même machine s'ouvre à côté.
                  if (!other && allowsSeveralSessions(active.protocol)) return activeId && connectAgain(active, activeId);
                  if (!other) return notify(tr("Ouvrez au moins deux onglets pour la vue partagée."));
                  setSplitId(other);
                  setFocusedPane("split");
                }}
              >
                <Columns2 size={16} />
              </button>
            )}
            {infoConn && (
              <button
                className={`info-toggle${showInfo && !infoCollapsed ? " on" : ""}`}
                title={showInfo && !infoCollapsed ? tr("Replier la fiche de connexion") : tr("Déplier la fiche de connexion")}
                aria-label={showInfo && !infoCollapsed ? tr("Replier la fiche de connexion") : tr("Déplier la fiche de connexion")}
                aria-expanded={showInfo && !infoCollapsed}
                onClick={() => {
                  // Même effet que la poignée de la fiche : replier en icônes / déplier.
                  // Si la fiche est masquée (réglage), le bouton l'affiche dépliée.
                  if (!showInfo) {
                    setShowInfo(true);
                    setInfoCollapsed(false);
                  } else setInfoCollapsed((v) => !v);
                }}
              >
                ⓘ
              </button>
            )}
            </div>
          </div>
          <div className="content" ref={contentRef}>
            {dropZone && (
              <div className="drop-zones" style={{ width: dropZone.width }}>
                <div className={dropZone.side === "left" ? "on" : ""}><span><Columns2 size={16} /> {tr("Afficher à gauche")}</span></div>
                <div className={dropZone.side === "right" ? "on" : ""}><span><Columns2 size={16} /> {tr("Afficher à droite")}</span></div>
              </div>
            )}
            {tourOpen && (
              <>
                {!(infoConn && showInfo) && <span className={ghost("info")} data-tour="anchor-info"><i style={{ width: "60%" }} /><i style={{ width: "40%" }} /><i /><i /><i /><i /><i style={{ width: "70%" }} /></span>}
              </>
            )}
            {tabs.map((t) => (
              <SessionView
                key={t.id}
                connection={t.conn}
                tabId={t.id}
                label={tabLabel(t.conn.name, t.id)}
                active={t.id === activeId || t.id === splitId}
                pane={splitId ? (t.id === splitId ? "split" : t.id === activeId ? "main" : undefined) : undefined}
                focused={!splitId || (t.id === splitId ? focusedPane === "split" : focusedPane === "main")}
                onFocusPane={() => splitId && setFocusedPane(t.id === splitId ? "split" : "main")}
                covered={!!dialog || paletteOpen || tourOpen || (updatePrompt && !!update)}
                startSignal={startSignals[t.id] ?? 0}
                settings={settings}
                onStatus={(st) => (live.current[t.id] = st)}
                onManageSnippets={() => setDialog({ kind: "snippets" })}
                snippetsVersion={snippetsVersion}
                toolsTarget={t.id === captureTab ? toolsSlot : null}
                onConnected={() => {
                  remember([t.conn.id]);
                  if (!t.conn.fingerprint && (t.conn.protocol === "ssh" || t.conn.protocol === "rdp")) refresh();
                }}
              />
            ))}
            {!active && <EmptyState empty={all.length === 0} onAdd={() => setDialog({ kind: "connection" })} onImport={() => setDialog({ kind: "vault" })} />}
            {infoConn && showInfo && (
              <InfoPanel
                connection={infoConn}
                width={shownInfoWidth}
                onResize={setInfoWidth}
                collapsed={infoCollapsed}
                onToggleCollapsed={() => setInfoCollapsed((v) => !v)}
                folderName={infoFolder && folderPath(folders, infoFolder.id)}
                onConnect={tabIds.includes(infoConn.id) ? undefined : () => connect(infoConn)}
                onEdit={() => setDialog({ kind: "connection", connection: infoConn, folderId: infoFolder?.id })}
                onDelete={() => deleteConnection(infoConn)}
                onForgetFingerprint={async () => {
                  await api.forgetFingerprint(infoConn.id);
                  await refresh();
                  notify(tr("Empreinte oubliée : la prochaine connexion mémorisera la nouvelle."));
                }}
              />
            )}
          </div>
        </main>
      </div>

      <footer className="statusbar">
        <button className="status-btn" onClick={() => setDialog({ kind: "vault" })}>
          <span className="dot" />{tr("Coffre déverrouillé")}
        </button>
        <span>{tr(tabs.length > 1 ? "{n} onglets ouverts" : "{n} onglet ouvert", { n: tabs.length })}</span>
        <span>{tr(all.length > 1 ? "{n} connexions" : "{n} connexion", { n: all.length })}</span>
        <span className="vibe" title={tr("Ce logiciel a été entièrement écrit avec l'IA")}>
          <Star className="vibe-star" size={12} strokeWidth={2.4} />
          <span className="vibe-text" aria-label={tr("Entièrement Vibecodé")}>
            {[...tr("Entièrement Vibecodé")].map((ch, i) => (
              <span key={i} aria-hidden style={{ animationDelay: `${i * 0.08}s` }}>{ch === " " ? "\u00a0" : ch}</span>
            ))}
          </span>
        </span>
        {update ? (
          <button className="right update-btn" disabled={updating !== undefined} onClick={installUpdate}>
            <Download size={13} />
            {updating === undefined ? tr("Version {v} disponible : installer et redémarrer", { v: update.version }) : tr("Téléchargement") + (updating !== null ? ` ${updating} %` : "…")}
          </button>
        ) : (
          <span className="right">LoggedIn v{APP_VERSION}</span>
        )}
      </footer>

      {paletteOpen && <QuickConnect connections={all} onPick={open} onClose={() => setPaletteOpen(false)} />}
      {dialog?.kind === "connection" && (
        <ConnectionDialog
          folders={folders}
          connection={dialog.connection}
          folderId={dialog.folderId}
          onClose={() => setDialog(null)}
          onSaved={saved(dialog.connection ? tr("Connexion enregistrée.") : tr("Connexion ajoutée."))}
        />
      )}
      {dialog?.kind === "folder" && (
        <FolderDialog folders={folders} folder={dialog.folder} parentId={dialog.parentId} onClose={() => setDialog(null)} onSaved={saved(dialog.folder ? tr("Dossier enregistré.") : tr("Dossier créé."))} />
      )}
      {dialog?.kind === "vault" && (
        <VaultPanel connectionCount={all.length} onClose={() => setDialog(null)} onChanged={refresh} onLock={lock} notify={notify} />
      )}
      {dialog?.kind === "history" && (
        <HistoryDialog
          onClose={() => setDialog(null)}
          exists={(id) => byId.has(id)}
          onConnect={(id) => {
            const c = byId.get(id);
            if (c) connect(c);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "discover" && (
        <DiscoverDialog
          folders={folders}
          onClose={() => setDialog(null)}
          onAdded={(n) => {
            setDialog(null);
            refresh();
            notify(tr("{n} connexions ajoutées.", { n }));
          }}
        />
      )}
      {dialog?.kind === "snippets" && <SnippetsDialog onClose={() => setDialog(null)} onChanged={() => setSnippetsVersion((v) => v + 1)} />}
      {dialog?.kind === "credentials" && <CredentialsDialog onClose={() => setDialog(null)} onChanged={refresh} notify={notify} />}
      {updatePrompt && update && (
        <UpdateDialog
          update={update}
          progress={updating}
          inSession={updatePrompt === "later"}
          onInstall={installUpdate}
          onLater={() => {
            dismissedUpdate.current = update.version;
            setUpdatePrompt(false);
          }}
        />
      )}
      {dialog?.kind === "settings" && <SettingsDialog settings={settings} onChange={updateSettings} onClose={() => setDialog(null)} notify={notify} onStartTour={() => { setDialog(null); setTourOpen(true); }} />}
      {tourOpen && <Tour steps={tourSteps()} onStep={setTourGhost} onClose={() => { setTourOpen(false); localStorage.setItem(TOUR_KEY, "1"); }} />}
      {tabMenu && menuTab && (
        <div className="ctx-menu tab-menu" role="menu" style={{ left: tabMenu.x, top: tabMenu.y }}>
          {allowsSeveralSessions(menuTab.conn.protocol) && (
            <>
              <button role="menuitem" onClick={() => { setTabMenu(undefined); connectAgain(menuTab.conn, menuTab.id); }}>
                <Columns2 size={13} /> {tr("Nouvelle session côte à côte")}
              </button>
              <button role="menuitem" onClick={() => { setTabMenu(undefined); connectAgain(menuTab.conn); }}>
                <CopyPlus size={13} /> {tr("Nouvelle session dans un onglet")}
              </button>
              <hr />
            </>
          )}
          {!DETACHED && (
            <button role="menuitem" onClick={() => { setTabMenu(undefined); detach(menuTab.id); }}>
              <AppWindow size={13} /> {tr("Détacher dans une nouvelle fenêtre")}
            </button>
          )}
          <button role="menuitem" onClick={() => { setTabMenu(undefined); close(menuTab.id); }}>
            <X size={13} /> {tr("Fermer l'onglet")}
          </button>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
