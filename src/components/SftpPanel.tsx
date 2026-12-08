import { ArrowUp, Download, File, Folder, FolderPlus, Link2, RefreshCw, Upload, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { api, errorMessage } from "../api";
import type { SftpEntry } from "../types";
import { lang, tr } from "../i18n";

interface Props {
  sessionId: string;
  onClose: () => void;
}

function size(n: number) {
  if (n < 1024) return `${n} o`;
  const u = lang === "en" ? ["KB", "MB", "GB", "TB"] : ["Ko", "Mo", "Go", "To"];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return `${n.toLocaleString(lang === "en" ? "en-GB" : "fr-FR", { maximumFractionDigits: n < 10 ? 1 : 0 })} ${u[i]}`;
}

function date(s?: number | null) {
  if (!s) return "";
  return new Date(s * 1000).toLocaleString(lang === "en" ? "en-GB" : "fr-FR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
}

const parent = (p: string) => p.replace(/\/[^/]+\/?$/, "") || "/";

/** Explorateur de fichiers SFTP, ouvert sur la même connexion que le terminal. */
export function SftpPanel({ sessionId, onClose }: Props) {
  const [path, setPath] = useState<string>();
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [edit, setEdit] = useState<{ kind: "mkdir" | "rename"; value: string; entry?: SftpEntry }>();
  const [over, setOver] = useState(false);
  const [hidden, setHidden] = useState(false);

  const load = useCallback(
    async (p?: string) => {
      setError(undefined);
      try {
        const r = await api.sftpList(sessionId, p);
        setPath(r.path);
        setEntries(r.entries);
        setSelected(undefined);
      } catch (e) {
        setError(errorMessage(e));
      }
    },
    [sessionId],
  );

  useEffect(() => {
    load();
  }, [load]);

  const task = async (label: string, f: () => Promise<unknown>) => {
    setBusy(label);
    setError(undefined);
    try {
      await f();
      await load(path);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(undefined);
  };

  const upload = (locals?: string[]) => path && task(tr("Envoi…"), () => api.sftpUpload(sessionId, path, locals));

  // Glisser-déposer de fichiers depuis l'explorateur Windows.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let gone = false;
    import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
      getCurrentWebview()
        .onDragDropEvent((e) => {
          const el = document.getElementById(`sftp-${sessionId}`);
          if (!el || !el.offsetParent) return;
          const inside = (pos: { x: number; y: number }) => {
            const r = el.getBoundingClientRect();
            const z = window.devicePixelRatio || 1;
            return pos.x / z >= r.left && pos.x / z <= r.right && pos.y / z >= r.top && pos.y / z <= r.bottom;
          };
          const p = e.payload;
          if (p.type === "over") setOver(inside(p.position));
          else if (p.type === "drop") {
            setOver(false);
            if (inside(p.position)) upload(p.paths);
          } else setOver(false);
        })
        .then((u) => (gone ? u() : (unlisten = u))),
    );
    return () => {
      gone = true;
      unlisten?.();
    };
  });

  const shown = hidden ? entries : entries.filter((e) => !e.name.startsWith("."));
  const sel = entries.find((e) => e.path === selected);

  const open = (e: SftpEntry) => {
    if (e.isDir) load(e.path);
    else task(tr("Téléchargement de {name}…", { name: e.name }), () => api.sftpDownload(sessionId, e.path, e.name));
  };

  const submitEdit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!edit || !path || !edit.value.trim()) return setEdit(undefined);
    const target = `${path.replace(/\/$/, "")}/${edit.value.trim()}`;
    const e = edit;
    setEdit(undefined);
    if (e.kind === "mkdir") task(tr("Création…"), () => api.sftpMkdir(sessionId, target));
    else if (e.entry && e.entry.name !== e.value.trim()) task(tr("Renommage…"), () => api.sftpRename(sessionId, e.entry!.path, target));
  };

  const crumbs = (path ?? "").split("/").filter(Boolean);

  return (
    <aside id={`sftp-${sessionId}`} className={`sftp${over ? " drop" : ""}`}>
      <header className="sftp-head">
        <strong>{tr("Fichiers")}</strong>
        <div className="sftp-tools">
          <button title={tr("Dossier parent")} disabled={!path || path === "/"} onClick={() => path && load(parent(path))}><ArrowUp size={15} /></button>
          <button title={hidden ? tr("Masquer les fichiers cachés") : tr("Afficher les fichiers cachés")} className={hidden ? "on" : ""} onClick={() => setHidden(!hidden)}>.*</button>
          <button title={tr("Actualiser")} onClick={() => load(path)}><RefreshCw size={14} /></button>
          <button title={tr("Nouveau dossier")} onClick={() => setEdit({ kind: "mkdir", value: "" })}><FolderPlus size={15} /></button>
          <button title={tr("Envoyer des fichiers")} onClick={() => upload()}><Upload size={15} /></button>
          <button title={tr("Fermer le panneau")} onClick={onClose}><X size={15} /></button>
        </div>
      </header>
      <nav className="sftp-path">
        <button onClick={() => load("/")}>/</button>
        {crumbs.map((c, i) => (
          <button key={i} onClick={() => load("/" + crumbs.slice(0, i + 1).join("/"))}>
            {c}
            {i < crumbs.length - 1 ? " /" : ""}
          </button>
        ))}
      </nav>
      {edit && (
        <form className="sftp-edit" onSubmit={submitEdit}>
          <input
            autoFocus
            value={edit.value}
            placeholder={edit.kind === "mkdir" ? tr("Nom du dossier") : tr("Nouveau nom")}
            onChange={(e) => setEdit({ ...edit, value: e.target.value })}
            onKeyDown={(e) => e.key === "Escape" && setEdit(undefined)}
          />
          <button className="primary">OK</button>
        </form>
      )}
      <ul className="sftp-list">
        {shown.length === 0 && !error && <li className="muted empty">{tr("Dossier vide")}</li>}
        {shown.map((e) => (
          <li
            key={e.path}
            className={e.path === selected ? "on" : ""}
            onClick={() => setSelected(e.path)}
            onDoubleClick={() => open(e)}
            title={e.isDir ? tr("Double-clic pour ouvrir") : tr("Double-clic pour télécharger")}
          >
            <span className="ico">{e.isDir ? <Folder size={15} /> : e.isLink ? <Link2 size={15} /> : <File size={15} />}</span>
            <span className="name">{e.name}</span>
            <span className="size">{e.isDir ? "" : size(e.size)}</span>
            <span className="date">{date(e.modified)}</span>
          </li>
        ))}
      </ul>
      <footer className="sftp-foot">
        {busy ? (
          <span className="muted">{busy}</span>
        ) : error ? (
          <span className="error">{error}</span>
        ) : sel ? (
          <>
            {!sel.isDir && <button onClick={() => open(sel)}><Download size={13} /> {tr("Télécharger")}</button>}
            <button onClick={() => setEdit({ kind: "rename", value: sel.name, entry: sel })}>{tr("Renommer")}</button>
            <button
              className="danger"
              onClick={() => confirm(tr("Supprimer « {name} » ?", { name: sel.name })) && task(tr("Suppression…"), () => api.sftpDelete(sessionId, sel.path, sel.isDir))}
            >
              {tr("Supprimer")}
            </button>
          </>
        ) : (
          <span className="muted">{tr("Glissez des fichiers ici pour les envoyer.")}</span>
        )}
      </footer>
    </aside>
  );
}
