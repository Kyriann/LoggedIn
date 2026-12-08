import { CircleAlert, LogIn, LogOut, Play, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, errorMessage } from "../api";
import type { LogEntry, LogEvent } from "../types";
import { Modal } from "./Modal";
import { ProtocolBadge } from "./ProtocolBadge";
import { lang, tr } from "../i18n";

const EVENTS: Record<LogEvent, { label: string; icon: typeof LogIn }> = {
  opened: { label: tr("Ouverte"), icon: LogIn },
  closed: { label: tr("Fermée"), icon: LogOut },
  failed: { label: tr("Échec"), icon: CircleAlert },
};

const dayFmt = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Journal des connexions : qui, quand, vers quel serveur, et les échecs. */
export function HistoryDialog({ onClose, onConnect, exists }: { onClose: () => void; onConnect: (id: string) => void; exists: (id: string) => boolean }) {
  const [list, setList] = useState<LogEntry[]>([]);
  const [query, setQuery] = useState("");
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    api.listHistory().then(setList).catch((e) => setError(errorMessage(e)));
  }, []);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = list.filter(
      (e) =>
        (!onlyFailed || e.event === "failed") &&
        (!q || [e.name, e.host, e.username ?? "", e.detail ?? ""].some((s) => s.toLowerCase().includes(q))),
    );
    const out: { day: string; rows: LogEntry[] }[] = [];
    for (const r of rows) {
      const day = dayFmt.format(new Date(r.at * 1000));
      if (out.at(-1)?.day !== day) out.push({ day, rows: [] });
      out.at(-1)!.rows.push(r);
    }
    return out;
  }, [list, query, onlyFailed]);

  const failures = list.filter((e) => e.event === "failed").length;

  return (
    <Modal title={tr("Journal des connexions")} onClose={onClose} wide>
      <div className="history">
        <div className="history-bar">
          <label className="history-search">
            <Search size={14} />
            <input autoFocus placeholder={tr("Filtrer par nom, hôte, utilisateur…")} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="segmented">
            <button className={!onlyFailed ? "on" : ""} onClick={() => setOnlyFailed(false)}>{tr("Tout")} ({list.length})</button>
            <button className={onlyFailed ? "on" : ""} onClick={() => setOnlyFailed(true)}>{tr("Échecs")} ({failures})</button>
          </div>
        </div>
        <div className="history-list">
          {groups.length === 0 && <p className="muted empty">{list.length === 0 ? tr("Aucune connexion enregistrée pour l'instant.") : tr("Aucun résultat.")}</p>}
          {groups.map((g) => (
            <section key={g.day}>
              <h3>{g.day}</h3>
              <table>
                <tbody>
                  {g.rows.map((e, i) => {
                    const ev = EVENTS[e.event];
                    const Icon = ev.icon;
                    return (
                      <tr key={i} className={`ev-${e.event}`}>
                        <td className="t">{timeFmt.format(new Date(e.at * 1000))}</td>
                        <td className="ev"><Icon size={13} /> {ev.label}</td>
                        <td><ProtocolBadge protocol={e.protocol} /></td>
                        <td className="n">{e.name}</td>
                        <td className="h">{e.username ? `${e.username}@` : ""}{e.host}:{e.port}</td>
                        <td className="d" title={e.detail ?? ""}>{e.detail}</td>
                        <td className="a">
                          {exists(e.connectionId) && (
                            <button className="icon-btn" title={tr("Se connecter")} onClick={() => onConnect(e.connectionId)}><Play size={13} /></button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
        <footer className="history-foot">
          <span className="muted small">{tr("Stocké dans le coffre chiffré, 1 000 dernières entrées.")}</span>
          {!confirmClear ? (
            <button className="ghost" disabled={list.length === 0} onClick={() => setConfirmClear(true)}><Trash2 size={14} /> {tr("Effacer le journal")}</button>
          ) : (
            <span className="confirm">
              {tr("Effacer les {n} entrées ?", { n: list.length })}
              <button className="ghost" onClick={() => setConfirmClear(false)}>{tr("Annuler")}</button>
              <button
                className="danger"
                onClick={async () => {
                  await api.clearHistory();
                  setList([]);
                  setConfirmClear(false);
                }}
              >
                {tr("Effacer")}
              </button>
            </span>
          )}
        </footer>
      </div>
    </Modal>
  );
}
