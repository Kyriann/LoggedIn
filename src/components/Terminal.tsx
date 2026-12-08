import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, errorMessage } from "../api";

export type SessionStatus = "connecting" | "connected" | "closed" | "error";

interface Props {
  connectionId: string;
  active: boolean;
  fontSize: number;
  onStatus: (status: SessionStatus, message?: string) => void;
}

const theme = {
  background: "#0a0c10",
  foreground: "#c9d1d9",
  cursor: "#7c5cff",
  selectionBackground: "#7c5cff55",
  black: "#1c202b", red: "#f87171", green: "#34d399", yellow: "#fbbf24",
  blue: "#60a5fa", magenta: "#a78bfa", cyan: "#22d3ee", white: "#e6e8ee",
};

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Terminal SSH : xterm.js côté interface, russh côté Rust. */
export function Terminal({ connectionId, active, fontSize, onStatus }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm>(null);
  const fit = useRef<FitAddon>(null);
  const statusRef = useRef(onStatus);
  useEffect(() => {
    statusRef.current = onStatus;
  });

  useEffect(() => {
    const t = new XTerm({
      fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
      fontSize,
      cursorBlink: true,
      theme,
      scrollback: 10000,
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
    t.writeln("\x1b[90mConnexion en cours…\x1b[0m");
    statusRef.current("connecting");

    api
      .sshOpen(connectionId, t.cols, t.rows, (e) => {
        if (e.type === "data") t.write(decode(e.data));
        else {
          t.writeln(`\r\n\x1b[90m— ${e.reason ?? "Connexion fermée"} —\x1b[0m`);
          statusRef.current("closed", e.reason ?? undefined);
        }
      })
      .then((id) => {
        if (disposed) return void api.sshClose(id);
        sessionId = id;
        statusRef.current("connected");
        t.focus();
      })
      .catch((err) => {
        t.writeln(`\x1b[31m${errorMessage(err)}\x1b[0m`);
        statusRef.current("error", errorMessage(err));
      });

    const input = t.onData((d) => sessionId && api.sshWrite(sessionId, d));
    const resize = t.onResize(({ cols, rows }) => sessionId && api.sshResize(sessionId, cols, rows));
    const observer = new ResizeObserver(() => {
      if (host.current?.offsetParent) f.fit();
    });
    observer.observe(host.current!);

    return () => {
      disposed = true;
      observer.disconnect();
      input.dispose();
      resize.dispose();
      if (sessionId) api.sshClose(sessionId);
      t.dispose();
    };
  }, [connectionId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (term.current) {
      term.current.options.fontSize = fontSize;
      fit.current?.fit();
    }
  }, [fontSize]);

  useEffect(() => {
    if (active) {
      requestAnimationFrame(() => {
        fit.current?.fit();
        term.current?.focus();
      });
    }
  }, [active]);

  return <div className="terminal" ref={host} />;
}
