import { isTauri } from "@tauri-apps/api/core";
import { Check, Globe, KeyRound, RotateCw, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage, type Rect } from "../api";
import type { Connection } from "../types";
import type { SessionStatus } from "./Terminal";
import { tr } from "../i18n";

/** Adresse affichée (même règle que le cœur Rust). */
export function webUrl(c: Connection): string {
  if (/^https?:\/\//.test(c.host)) return c.host;
  const scheme = c.port === 80 ? "http" : "https";
  return c.port === 80 || c.port === 443 ? `${scheme}://${c.host}/` : `${scheme}://${c.host}:${c.port}/`;
}

/** Page de démonstration (navigateur seul), générique. */
const DEMO = `<body style="margin:0;font-family:system-ui;background:#eef1f6;display:grid;place-items:center;height:100vh">
<form style="background:#fff;padding:28px 32px;border-radius:10px;box-shadow:0 8px 30px #0002;width:280px">
<h3 style="margin:0 0 4px">Console d'administration</h3><p style="color:#667;margin:0 0 18px;font-size:13px">Contrôleur de gestion à distance</p>
<input placeholder="Utilisateur" style="width:100%;padding:8px;margin-bottom:8px;box-sizing:border-box">
<input type="password" placeholder="Mot de passe" style="width:100%;padding:8px;margin-bottom:14px;box-sizing:border-box">
<button type="button" style="width:100%;padding:9px;background:#2563eb;color:#fff;border:0;border-radius:6px">Connexion</button></form></body>`;

interface Props {
  connection: Connection;
  active: boolean;
  /** Une fenêtre de dialogue est ouverte : la vue native doit s'effacer. */
  covered: boolean;
  onStatus: (s: SessionStatus, message?: string) => void;
}

/**
 * Console web dans l'onglet. Sous Tauri, une vue web native est posée
 * exactement sur la zone de l'onglet et suit ses déplacements.
 */
export function WebConsole({ connection, active, covered, onStatus }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const label = useRef<string>(undefined);
  const visible = useRef(false);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState<string>();
  const statusRef = useRef(onStatus);
  useEffect(() => {
    statusRef.current = onStatus;
  });

  const rect = (): Rect => {
    const r = host.current!.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };
  const sync = () => {
    if (label.current && host.current) api.webBounds(label.current, rect(), visible.current && host.current.offsetParent !== null).catch(() => {});
  };

  useEffect(() => {
    if (!isTauri()) return void statusRef.current("connected");
    let disposed = false;
    api
      .webOpen(connection.id, rect())
      .then((l) => {
        if (disposed) return void api.webClose(l);
        label.current = l;
        statusRef.current("connected");
        sync();
      })
      .catch((e) => {
        setError(errorMessage(e));
        statusRef.current("error", errorMessage(e));
      });
    const observer = new ResizeObserver(sync);
    observer.observe(host.current!);
    window.addEventListener("resize", sync);
    return () => {
      disposed = true;
      observer.disconnect();
      window.removeEventListener("resize", sync);
      if (label.current) api.webClose(label.current);
      label.current = undefined;
    };
  }, [connection.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    visible.current = active && !covered;
    // Laisse la mise en page se faire (vue partagée, panneau d'infos) avant de placer la vue.
    requestAnimationFrame(sync);
  });

  const copy = async (what: "username" | "password") => {
    try {
      await api.copySecret(connection.id, what);
      setCopied(what);
      setTimeout(() => setCopied(undefined), 2000);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="web-console">
      <div className="web-bar">
        <span className="url" title={webUrl(connection)}><Globe size={13} /> {webUrl(connection)}</span>
        {connection.username && (
          <button title={tr("Copier le nom d'utilisateur")} onClick={() => copy("username")}>
            {copied === "username" ? <Check size={13} /> : <User size={13} />} {tr("Utilisateur")}
          </button>
        )}
        {connection.hasPassword && (
          <button title={tr("Copier le mot de passe (effacé du presse-papiers après 30 s)")} onClick={() => copy("password")}>
            {copied === "password" ? <Check size={13} /> : <KeyRound size={13} />} {tr("Mot de passe")}
          </button>
        )}
        <button title={tr("Recharger la page")} onClick={() => label.current && api.webReload(label.current)}><RotateCw size={13} /></button>
      </div>
      <div className="web-host" ref={host}>
        {!isTauri() && <iframe title={connection.name} srcDoc={DEMO} sandbox="" />}
        {error && <div className="web-note">{error}</div>}
      </div>
    </div>
  );
}
