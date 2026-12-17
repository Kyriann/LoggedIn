import { ArrowDown, ArrowUp, FolderOutput, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage } from "../api";
import type { Snippet, SnippetFolder } from "../types";
import { Modal } from "./Modal";
import { tr } from "../i18n";
import { groupSnippets, moveTargetAfter } from "../snippetFolders";

interface Drag {
  kind: "snip" | "folder";
  id: string;
  /** Commandes déplacées ensemble (sélection multiple), dans l'ordre affiché. */
  ids?: string[];
  name: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  /** Commande : dossier visé (null : sans dossier ; absent : aucun). */
  folderId?: string | null;
  beforeId?: string;
  /** Dossier : se place avant ce dossier ("" : à la fin ; absent : aucune cible). */
  beforeFolderId?: string;
}

interface Menu {
  x: number;
  y: number;
  snippet?: Snippet;
  /** Plusieurs commandes sélectionnées (Ctrl+clic, Maj+clic). */
  snippets?: Snippet[];
  folder?: SnippetFolder;
  /** Deuxième clic sur « Supprimer » attendu. */
  confirm?: boolean;
  /** Liste des dossiers affichée pour « Déplacer vers ». */
  pickFolder?: boolean;
}

type Form = { id?: string; name: string; command: string; folderId: string | null };

/**
 * Gestion des commandes enregistrées (stockées dans le coffre chiffré), rangées en dossiers.
 * Mêmes gestes que l'arbre des connexions : glisser-déposer, Ctrl/Maj+clic, clic droit.
 */
export function SnippetsDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [list, setList] = useState<Snippet[]>([]);
  const [folders, setFolders] = useState<SnippetFolder[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<string>>(new Set());
  const anchor = useRef<string>(undefined);
  const [menu, setMenu] = useState<Menu>();
  /** Dossier renommé (id) ou créé (id absent). */
  const [naming, setNaming] = useState<{ id?: string; name: string }>();
  const [drag, setDrag] = useState<Drag>();
  const dragRef = useRef<Drag>(undefined);
  const justDropped = useRef(false);

  const refresh = () =>
    Promise.all([api.listSnippets(), api.listSnippetFolders()])
      .then(([s, f]) => {
        setList(s);
        setFolders(f);
      })
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    refresh();
  }, []);

  /** Applique une modification puis recharge (et prévient les menus Snippets des sessions). */
  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      setError(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
    await refresh();
    onChanged();
  };

  const sections = useMemo(() => groupSnippets(folders, list), [folders, list]);
  const ordered = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const q = query.trim().toLowerCase();
  const shown = q
    ? sections
        .map((s) => ({ ...s, items: s.items.filter((x) => [x.name, x.command, s.name].some((v) => v.toLowerCase().includes(q))) }))
        .filter((s) => s.items.length > 0)
    : sections.filter((s) => s.id !== null || s.items.length > 0 || (drag?.active && drag.kind === "snip"));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    try {
      await api.saveSnippet(form.id, form.name, form.command, form.folderId);
      setForm(null);
      setError(undefined);
      await refresh();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const saveName = async () => {
    const n = naming;
    setNaming(undefined);
    if (!n || !n.name.trim()) return;
    const old = n.id ? folders.find((f) => f.id === n.id) : undefined;
    if (old && old.name === n.name.trim()) return;
    await run(() => api.saveSnippetFolder(n.id, n.name));
  };

  // Le menu se ferme au clic ailleurs, à Échap, au défilement ou si la fenêtre perd le focus.
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "blur" && e.target !== window) return;
      if (e.type === "mousedown" && (e.target as HTMLElement).closest?.(".ctx-menu")) return;
      if (e.type === "keydown") e.stopPropagation();
      setMenu(undefined);
    };
    const events = ["mousedown", "keydown", "blur", "resize"] as const;
    events.forEach((t) => window.addEventListener(t, close, true));
    document.addEventListener("scroll", close, true);
    return () => {
      events.forEach((t) => window.removeEventListener(t, close, true));
      document.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const openMenu = (e: React.MouseEvent, m: Omit<Menu, "x" | "y">) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ ...m, x: Math.min(e.clientX, window.innerWidth - 230), y: Math.min(e.clientY, window.innerHeight - 220) });
  };

  const clickSnippet = (e: React.MouseEvent, s: Snippet) => {
    if (justDropped.current) return;
    if (e.ctrlKey || e.metaKey) {
      setSel((prev) => {
        const next = new Set(prev);
        if (next.has(s.id)) next.delete(s.id);
        else next.add(s.id);
        return next;
      });
      anchor.current = s.id;
      return;
    }
    if (e.shiftKey && anchor.current) {
      const order = [...document.querySelectorAll<HTMLElement>(".snippet-tree [data-snip-id]")].map((el) => el.dataset.snipId!);
      const a = order.indexOf(anchor.current);
      const b = order.indexOf(s.id);
      if (a >= 0 && b >= 0) {
        setSel(new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)));
        return;
      }
    }
    anchor.current = s.id;
    setSel(new Set([s.id]));
  };

  /** Commandes dans l'ordre affiché (pour garder cet ordre une fois déplacées). */
  const orderOf = (ss: Snippet[]) => {
    const pos = new Map(ordered.map((s, i) => [s.id, i]));
    return ss.map((s) => s.id).sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));
  };

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Glisser-déposer à la souris, comme l'arbre des connexions.
  useEffect(() => {
    if (!drag) return;
    const move = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const active = d.active || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 5;
      let folderId: string | null | undefined;
      let beforeId: string | undefined;
      let beforeFolderId: string | undefined;
      if (active) {
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const sec = el?.closest<HTMLElement>("[data-sfolder]");
        if (d.kind === "snip") {
          if (sec) folderId = sec.dataset.sfolder || null;
          const row = el?.closest<HTMLElement>("[data-snip-id]");
          if (sec && row) {
            const moving = new Set(d.ids ?? [d.id]);
            const items = sections.find((s) => (s.id ?? "") === sec.dataset.sfolder)?.items ?? [];
            const r = row.getBoundingClientRect();
            if (!moving.has(row.dataset.snipId!)) {
              const i = items.findIndex((x) => x.id === row.dataset.snipId);
              let j = e.clientY > r.top + r.height / 2 ? i + 1 : i;
              while (items[j] && moving.has(items[j].id)) j++;
              beforeId = items[j]?.id;
            }
          }
        } else if (sec?.dataset.sfolder && sec.dataset.sfolder !== d.id) {
          // Moitié haute de l'en-tête d'un dossier : avant lui ; ailleurs dans le dossier : après.
          const head = sec.querySelector<HTMLElement>(".folder")!.getBoundingClientRect();
          beforeFolderId = e.clientY < head.top + head.height / 2 ? sec.dataset.sfolder : moveTargetAfter(folders, sec.dataset.sfolder, d.id) ?? "";
        } else if (sec && !sec.dataset.sfolder) {
          beforeFolderId = folders.find((f) => f.id !== d.id)?.id ?? "";
        } else if (el?.closest(".snippet-tree") && !sec) {
          beforeFolderId = "";
        }
      }
      const next = { ...d, x: e.clientX, y: e.clientY, active, folderId, beforeId, beforeFolderId };
      dragRef.current = next;
      setDrag(next);
    };
    const up = () => {
      const d = dragRef.current;
      dragRef.current = undefined;
      setDrag(undefined);
      if (!d?.active) return;
      justDropped.current = true;
      setTimeout(() => (justDropped.current = false), 0);
      if (d.kind === "snip" && d.folderId !== undefined) {
        const ids = d.ids ?? [d.id];
        run(() => api.moveSnippets(ids, d.folderId!, d.beforeId));
      }
      if (d.kind === "folder" && d.beforeFolderId !== undefined) {
        const i = folders.findIndex((f) => f.id === d.id);
        const unchanged = (folders[i + 1]?.id ?? "") === d.beforeFolderId;
        if (!unchanged) run(() => api.moveSnippetFolder(d.id, d.beforeFolderId || undefined));
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [drag !== undefined, sections]); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (e: React.MouseEvent, kind: Drag["kind"], id: string, name: string) => {
    if (e.button !== 0 || q || naming) return;
    if ((e.target as HTMLElement).closest(".folder-tools, .snippet-tools, input")) return;
    e.preventDefault();
    let ids: string[] | undefined;
    if (kind === "snip" && sel.has(id) && sel.size > 1) ids = orderOf(list.filter((s) => sel.has(s.id)));
    const d: Drag = { kind, id, ids, name: ids ? tr("{n} commandes", { n: ids.length }) : name, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false };
    dragRef.current = d;
    setDrag(d);
  };

  /** Monte ou descend une commande dans son dossier. */
  const shift = (s: Snippet, dir: -1 | 1) => {
    const sec = sections.find((x) => x.items.some((i) => i.id === s.id));
    if (!sec) return;
    const i = sec.items.findIndex((x) => x.id === s.id);
    if (dir === -1 && i > 0) run(() => api.moveSnippets([s.id], sec.id, sec.items[i - 1].id));
    if (dir === 1 && i < sec.items.length - 1) run(() => api.moveSnippets([s.id], sec.id, sec.items[i + 2]?.id));
  };
  /** Monte ou descend un dossier. */
  const shiftFolder = (f: SnippetFolder, dir: -1 | 1) => {
    const i = folders.findIndex((x) => x.id === f.id);
    if (dir === -1 && i > 0) run(() => api.moveSnippetFolder(f.id, folders[i - 1].id));
    if (dir === 1 && i < folders.length - 1) run(() => api.moveSnippetFolder(f.id, folders[i + 2]?.id));
  };

  const folderOptions = [{ id: null as string | null, label: tr("Sans dossier") }, ...folders.map((f) => ({ id: f.id as string | null, label: f.name }))];
  const pickList = (ids: string[]) => (
    <div className="ctx-folders">
      {folderOptions.map((o) => (
        <button key={o.id ?? ""} role="menuitem" onClick={() => { setMenu(undefined); setSel(new Set()); run(() => api.moveSnippets(ids, o.id)); }}>{o.label}</button>
      ))}
    </div>
  );

  const nameInput = (
    <input
      autoFocus
      className="snippet-folder-input"
      value={naming?.name ?? ""}
      placeholder={tr("Nom du dossier")}
      maxLength={200}
      onChange={(e) => setNaming({ ...naming, name: e.target.value })}
      onBlur={saveName}
      onKeyDown={(e) => {
        if (e.key === "Enter") saveName();
        if (e.key === "Escape") {
          e.stopPropagation();
          setNaming(undefined);
        }
      }}
    />
  );

  if (form) {
    return (
      <Modal title={tr("Commandes enregistrées")} onClose={onClose}>
        <div className="cred-panel snippets-panel">
          <form className="form" onSubmit={submit}>
            <label>{tr("Nom")}<input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={tr("Espace disque")} /></label>
            <label>
              {tr("Commande")}
              <textarea rows={3} required spellCheck={false} value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="df -h" />
            </label>
            <label>
              {tr("Dossier")}
              <select value={form.folderId ?? ""} onChange={(e) => setForm({ ...form, folderId: e.target.value || null })}>
                {folderOptions.map((o) => <option key={o.id ?? ""} value={o.id ?? ""}>{o.label}</option>)}
              </select>
            </label>
            {error && <p className="error">{error}</p>}
            <footer>
              <button type="button" className="ghost" onClick={() => setForm(null)}>{tr("Retour")}</button>
              <button className="primary">{form.id ? tr("Enregistrer") : tr("Ajouter")}</button>
            </footer>
          </form>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={tr("Commandes enregistrées")} onClose={onClose}>
      <div
        className={`cred-panel snippets-panel${drag?.active ? " is-dragging" : ""}`}
        onKeyDown={(e) => {
          // Échap vide d'abord la sélection, avant de fermer la fenêtre.
          if (e.key === "Escape" && sel.size > 0) {
            e.stopPropagation();
            setSel(new Set());
          }
        }}
      >
        <p className="muted small">{tr("Des commandes que vous tapez souvent, à coller ou exécuter dans un terminal SSH depuis le bouton Snippets. Elles sont stockées dans le coffre chiffré.")}</p>
        <div className="snippets-bar">
          <input className="search" placeholder={tr("Rechercher une commande…")} value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="secondary" onClick={() => setNaming({ name: "" })}><FolderPlus size={15} /> {tr("Nouveau dossier")}</button>
        </div>
        <nav className="snippet-tree" onMouseDown={(e) => e.target === e.currentTarget && setSel(new Set())}>
          {shown.map((sec) => {
            const f = sec.id ? folders.find((x) => x.id === sec.id) : undefined;
            const key = sec.id ?? "";
            const isCollapsed = collapsed.has(key) && !q;
            const dropHere = drag?.active && drag.kind === "snip" && drag.folderId === sec.id;
            const dropBefore = drag?.active && drag.kind === "folder" && drag.beforeFolderId === sec.id;
            return (
              <div
                key={key}
                data-sfolder={key}
                className={`folder-block${dropHere ? " drop-target" : ""}${drag?.active && drag.kind === "folder" && drag.id === sec.id ? " dragging" : ""}`}
              >
                <div
                  className={`folder${dropBefore ? " drop-before" : ""}${f ? "" : " unfiled"}`}
                  onMouseDown={f ? (e) => startDrag(e, "folder", f.id, f.name) : undefined}
                  onContextMenu={f ? (e) => openMenu(e, { folder: f }) : undefined}
                >
                  {naming?.id && naming.id === sec.id ? (
                    nameInput
                  ) : (
                    <button className="folder-toggle" onClick={() => !justDropped.current && toggle(key)} onDoubleClick={() => f && setNaming({ id: f.id, name: f.name })}>
                      <span className="chevron">{isCollapsed ? "▸" : "▾"}</span>
                      <span className="folder-name" title={sec.name}>{sec.name}</span>
                    </button>
                  )}
                  {!naming && (
                    <span className="folder-tools">
                      <button title={tr("Nouvelle commande ici")} onClick={() => setForm({ name: "", command: "", folderId: sec.id })}><Plus size={13} /></button>
                      {f && <button title={tr("Renommer")} onClick={() => setNaming({ id: f.id, name: f.name })}><Pencil size={12} /></button>}
                      {f && <button title={tr("Supprimer le dossier")} onClick={(e) => openMenu(e, { folder: f })}><Trash2 size={12} /></button>}
                    </span>
                  )}
                  <span className="count">{sec.items.length}</span>
                </div>
                {!isCollapsed &&
                  sec.items.map((s) => {
                    const moving = drag?.active && drag.kind === "snip" && (drag.ids ?? [drag.id]).includes(s.id);
                    return (
                      <div
                        key={s.id}
                        data-snip-id={s.id}
                        className={`node snippet-node${sel.has(s.id) ? " selected" : ""}${moving ? " dragging" : ""}${drag?.active && drag.beforeId === s.id ? " drop-before" : ""}`}
                        onMouseDown={(e) => startDrag(e, "snip", s.id, s.name)}
                        onClick={(e) => clickSnippet(e, s)}
                        onDoubleClick={() => setForm({ id: s.id, name: s.name, command: s.command, folderId: sec.id })}
                        onContextMenu={(e) => {
                          const picked = sel.has(s.id) && sel.size > 1 ? ordered.filter((x) => sel.has(x.id)) : undefined;
                          if (!picked) setSel(new Set([s.id]));
                          openMenu(e, picked ? { snippets: picked } : { snippet: s });
                        }}
                        title={tr("Double-clic pour modifier")}
                      >
                        <div className="snippet-main">
                          <strong>{s.name}</strong>
                          <code className="snippet-code">{s.command}</code>
                        </div>
                        <span className="snippet-tools">
                          <button title={tr("Modifier")} onClick={(e) => { e.stopPropagation(); setForm({ id: s.id, name: s.name, command: s.command, folderId: sec.id }); }}><Pencil size={13} /></button>
                          <button title={tr("Supprimer")} onClick={(e) => { e.stopPropagation(); run(() => api.deleteSnippet(s.id)); }}><Trash2 size={13} /></button>
                        </span>
                      </div>
                    );
                  })}
                {!isCollapsed && sec.items.length === 0 && !q && (
                  <button className="node empty-node" onClick={() => setForm({ name: "", command: "", folderId: sec.id })}>{tr("Dossier vide · ajouter une commande")}</button>
                )}
              </div>
            );
          })}
          {naming && !naming.id && <div className="folder new-folder">{nameInput}</div>}
          {drag?.active && drag.kind === "folder" && <div className={`root-drop${drag.beforeFolderId === "" ? " drop-target" : ""}`}>{tr("Déposer ici pour mettre à la fin")}</div>}
          {ordered.length === 0 && folders.length === 0 && !naming && <p className="muted empty">{tr("Aucune commande enregistrée.")}</p>}
          {q && shown.length === 0 && <p className="muted empty">{tr("Aucun résultat")}</p>}
        </nav>
        <p className="muted small snippets-hint">{tr("Glissez-déposez pour réorganiser. Ctrl+clic ou Maj+clic pour en sélectionner plusieurs, clic droit pour les déplacer ou les supprimer.")}</p>
        {error && <p className="error">{error}</p>}
        <footer className="form-foot">
          <button className="primary" onClick={() => setForm({ name: "", command: "", folderId: null })}><Plus size={15} /> {tr("Nouvelle commande")}</button>
        </footer>
      </div>
      {menu && (
        <div className="ctx-menu" role="menu" style={{ left: menu.x, top: menu.pickFolder ? Math.max(8, Math.min(menu.y, window.innerHeight - 330)) : menu.y }}>
          {menu.snippets && (() => {
            const ss = menu.snippets;
            const ids = orderOf(ss);
            return (
              <>
                <div className="ctx-title">{tr("{n} commandes sélectionnées", { n: ss.length })}</div>
                <button role="menuitem" aria-expanded={!!menu.pickFolder} onClick={() => setMenu({ ...menu, pickFolder: !menu.pickFolder, confirm: false })}><FolderOutput size={13} /> {tr("Déplacer vers…")}</button>
                {menu.pickFolder && pickList(ids)}
                <hr />
                <button role="menuitem" className="danger" onClick={() => (menu.confirm ? (setMenu(undefined), setSel(new Set()), run(() => api.deleteSnippets(ids))) : setMenu({ ...menu, confirm: true }))}>
                  <Trash2 size={13} /> {menu.confirm ? tr("Confirmer la suppression") : tr("Supprimer les {n} commandes", { n: ss.length })}
                </button>
              </>
            );
          })()}
          {menu.snippet && (() => {
            const s = menu.snippet;
            const sec = sections.find((x) => x.items.some((i) => i.id === s.id));
            const i = sec?.items.findIndex((x) => x.id === s.id) ?? -1;
            return (
              <>
                <button role="menuitem" onClick={() => { setMenu(undefined); setForm({ id: s.id, name: s.name, command: s.command, folderId: sec?.id ?? null }); }}><Pencil size={13} /> {tr("Modifier")}</button>
                <button role="menuitem" disabled={i <= 0} onClick={() => { setMenu(undefined); shift(s, -1); }}><ArrowUp size={13} /> {tr("Monter")}</button>
                <button role="menuitem" disabled={!sec || i >= sec.items.length - 1} onClick={() => { setMenu(undefined); shift(s, 1); }}><ArrowDown size={13} /> {tr("Descendre")}</button>
                <button role="menuitem" aria-expanded={!!menu.pickFolder} onClick={() => setMenu({ ...menu, pickFolder: !menu.pickFolder, confirm: false })}><FolderOutput size={13} /> {tr("Déplacer vers…")}</button>
                {menu.pickFolder && pickList([s.id])}
                <hr />
                <button role="menuitem" className="danger" onClick={() => (menu.confirm ? (setMenu(undefined), setSel(new Set()), run(() => api.deleteSnippet(s.id))) : setMenu({ ...menu, confirm: true }))}>
                  <Trash2 size={13} /> {menu.confirm ? tr("Confirmer la suppression") : tr("Supprimer")}
                </button>
              </>
            );
          })()}
          {menu.folder && (() => {
            const f = menu.folder;
            const i = folders.findIndex((x) => x.id === f.id);
            const n = list.filter((s) => s.folderId === f.id).length;
            return (
              <>
                <button role="menuitem" onClick={() => { setMenu(undefined); setForm({ name: "", command: "", folderId: f.id }); }}><Plus size={13} /> {tr("Nouvelle commande ici")}</button>
                <button role="menuitem" onClick={() => { setMenu(undefined); setNaming({ id: f.id, name: f.name }); }}><Pencil size={13} /> {tr("Renommer")}</button>
                <button role="menuitem" disabled={i <= 0} onClick={() => { setMenu(undefined); shiftFolder(f, -1); }}><ArrowUp size={13} /> {tr("Monter")}</button>
                <button role="menuitem" disabled={i >= folders.length - 1} onClick={() => { setMenu(undefined); shiftFolder(f, 1); }}><ArrowDown size={13} /> {tr("Descendre")}</button>
                <hr />
                {n > 0 && (
                  <button role="menuitem" onClick={() => { setMenu(undefined); run(() => api.deleteSnippetFolder(f.id, false)); }}>
                    <Trash2 size={13} /> {tr("Supprimer le dossier, garder les commandes")}
                  </button>
                )}
                <button role="menuitem" className="danger" onClick={() => (menu.confirm || n === 0 ? (setMenu(undefined), run(() => api.deleteSnippetFolder(f.id, true))) : setMenu({ ...menu, confirm: true }))}>
                  <Trash2 size={13} /> {menu.confirm ? tr("Confirmer la suppression") : n > 0 ? tr("Supprimer le dossier et ses {n} commandes", { n }) : tr("Supprimer le dossier")}
                </button>
              </>
            );
          })()}
        </div>
      )}
      {drag?.active && <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }}>{drag.name}</div>}
    </Modal>
  );
}
