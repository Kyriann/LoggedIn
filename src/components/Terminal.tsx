import { useEffect, useRef, useState } from "react";
import { RadioTower } from "lucide-react";
import { broadcast, useBroadcast } from "../broadcast";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, errorMessage } from "../api";
import type { Settings, SshEvent } from "../types";
import { tr } from "../i18n";
import { setCapturer, terminalPng } from "../capture";

export type SessionStatus = "connecting" | "connected" | "closed" | "error";

interface Props {
  connectionId: string;
  /** Onglet qui porte la session (plusieurs onglets peuvent viser la même connexion). */
  tabId?: string;
  /** SSH par défaut ; Telnet et série utilisent le même terminal. */
  protocol?: "ssh" | "telnet" | "serial";
  active: boolean;
  settings: Settings;
  onStatus: (status: SessionStatus, message?: string) => void;
  /** Identifiant de la session SSH (pour ouvrir le panneau SFTP dessus). */
  onSession?: (sessionId: string | undefined) => void;
}

const theme = {
  background: "#0a0c10",
  foreground: "#c9d1d9",
  cursor: "#7c5cff",
  selectionBackground: "#7c5cff55",
  black: "#1c202b", red: "#f87171", green: "#34d399", yellow: "#fbbf24",
  blue: "#60a5fa", magenta: "#a78bfa", cyan: "#22d3ee", white: "#e6e8ee",
};

/** Couleurs de la capture d'écran : celles du terminal (8 de base, répétées en clair). */
const captureTheme = {
  background: theme.background,
  foreground: theme.foreground,
  ansi: [0, 1].flatMap(() => [theme.black, theme.red, theme.green, theme.yellow, theme.blue, theme.magenta, theme.cyan, theme.white]),
};

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Terminal SSH : xterm.js côté interface, russh côté Rust. */
export function Terminal({ connectionId, tabId = connectionId, protocol = "ssh", active, settings, onStatus, onSession }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm>(null);
  const fit = useRef<FitAddon>(null);
  const statusRef = useRef(onStatus);
  const sessionRef = useRef(onSession);
  const opts = useRef(settings);
  const [liveId, setLiveId] = useState<string>();
  const bc = useBroadcast();
  useEffect(() => {
    statusRef.current = onStatus;
    sessionRef.current = onSession;
  });

  useEffect(() => {
    const t = new XTerm({
      fontFamily: settings.terminalFontFamily,
      fontSize: settings.terminalFontSize,
      cursorBlink: settings.cursorBlink,
      cursorStyle: settings.cursorStyle,
      theme,
      scrollback: settings.scrollback,
      allowProposedApi: false,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    f.fit();
    term.current = t;
    fit.current = f;

    let sessionId: string | undefined;
    let disposed = false;
    t.writeln(`\x1b[90m${tr("Connexion en cours…")}\x1b[0m`);
    statusRef.current("connecting");

    const onEvent = (e: SshEvent) => {
        if (disposed) return;
        if (e.type === "data") t.write(decode(e.data));
        else {
          t.writeln(`\r\n\x1b[90m— ${e.reason ?? tr("Connexion fermée")} —\x1b[0m`);
          if (sessionId) broadcast.unregister(sessionId);
          setLiveId(undefined);
          setCapturer(tabId, undefined);
          statusRef.current("closed", e.reason ?? undefined);
          sessionRef.current?.(undefined);
        }
      };
    const opening =
      protocol === "ssh"
        ? api.sshOpen(connectionId, t.cols, t.rows, onEvent)
        : api.termOpen(connectionId, t.cols, t.rows, onEvent).then((id) => ({ sessionId: id, tunnels: [] }));
    opening
      .then(({ sessionId: id, tunnels }) => {
        if (disposed) return void api.sshClose(id);
        sessionId = id;
        setLiveId(id);
        broadcast.register(id);
        // La taille a pu changer pendant la connexion : on la renvoie au serveur.
        f.fit();
        api.sshResize(id, t.cols, t.rows);
        for (const tn of tunnels) {
          const route = `127.0.0.1:${tn.localPort} → ${tn.remoteHost}:${tn.remotePort}`;
          t.writeln(tn.error ? `\x1b[33mTunnel ${route} : ${tn.error}\x1b[0m` : `\x1b[90mTunnel ${route} actif\x1b[0m`);
        }
        statusRef.current("connected");
        setCapturer(tabId, () => terminalPng(t, captureTheme));
        sessionRef.current?.(id);
        t.focus();
      })
      .catch((err) => {
        t.writeln(`\x1b[31m${errorMessage(err)}\x1b[0m`);
        statusRef.current("error", errorMessage(err));
      });

    const input = t.onData((d) => sessionId && broadcast.send(sessionId, d));
    const selection = t.onSelectionChange(() => {
      const text = t.getSelection();
      if (opts.current.copyOnSelect && text) navigator.clipboard.writeText(text).catch(() => {});
    });
    const onContextMenu = (e: MouseEvent) => {
      if (!opts.current.rightClickPaste) return;
      e.preventDefault();
      const sel = t.getSelection();
      if (sel && !opts.current.copyOnSelect) {
        navigator.clipboard.writeText(sel).catch(() => {});
        t.clearSelection();
        return;
      }
      navigator.clipboard
        .readText()
        .then((text) => {
          if (sessionId && text) broadcast.send(sessionId, text);
        })
        .catch(() => {});
    };
    const el = host.current!;
    el.addEventListener("contextmenu", onContextMenu);
    const resize = t.onResize(({ cols, rows }) => sessionId && api.sshResize(sessionId, cols, rows));
    const observer = new ResizeObserver(() => {
      if (host.current?.offsetParent) f.fit();
    });
    observer.observe(host.current!);

    return () => {
      disposed = true;
      setCapturer(tabId, undefined);
      observer.disconnect();
      input.dispose();
      selection.dispose();
      el.removeEventListener("contextmenu", onContextMenu);
      resize.dispose();
      if (sessionId) {
        broadcast.unregister(sessionId);
        api.sshClose(sessionId);
      }
      sessionRef.current?.(undefined);
      t.dispose();
    };
  }, [connectionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Les réglages s'appliquent aux terminaux déjà ouverts.
  useEffect(() => {
    opts.current = settings;
    const t = term.current;
    if (!t) return;
    t.options.fontFamily = settings.terminalFontFamily;
    t.options.fontSize = settings.terminalFontSize;
    t.options.cursorStyle = settings.cursorStyle;
    t.options.cursorBlink = settings.cursorBlink;
    t.options.scrollback = settings.scrollback;
    fit.current?.fit();
  }, [settings]);

  useEffect(() => {
    if (active) {
      requestAnimationFrame(() => {
        fit.current?.fit();
        term.current?.focus();
      });
    }
  }, [active]);

  const sharing = bc.enabled && !!liveId && !broadcast.isExcluded(liveId);
  return (
    <div className={`terminal${sharing ? " broadcasting" : ""}`} ref={host}>
      {bc.enabled && liveId && (
        <button
          className={`broadcast-chip${sharing ? " on" : ""}`}
          title={sharing ? tr("Exclure ce terminal de la saisie simultanée") : tr("Inclure ce terminal dans la saisie simultanée")}
          onClick={() => broadcast.toggleExcluded(liveId)}
        >
          <RadioTower size={12} /> {sharing ? tr("Saisie simultanée") : tr("Exclu")}
        </button>
      )}
    </div>
  );
}
