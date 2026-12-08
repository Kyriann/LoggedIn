import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import type { Snippet } from "../types";
import { Modal } from "./Modal";

/** Gestion des commandes enregistrées (stockées dans le coffre chiffré). */
export function SnippetsDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [list, setList] = useState<Snippet[]>([]);
  const [form, setForm] = useState<{ id?: string; name: string; command: string } | null>(null);
  const [error, setError] = useState<string>();
  const refresh = () => api.listSnippets().then(setList).catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    refresh();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    try {
      await api.saveSnippet(form.id, form.name, form.command);
      setForm(null);
      setError(undefined);
      refresh();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Modal title="Commandes enregistrées" onClose={onClose}>
      <div className="cred-panel">
        <p className="muted small">Des commandes que vous tapez souvent, à coller ou exécuter dans un terminal SSH depuis le bouton Snippets. Elles sont stockées dans le coffre chiffré.</p>
        {!form && (
          <>
            <ul className="cred-list">
              {list.length === 0 && <li className="muted empty">Aucune commande enregistrée.</li>}
              {list.map((s) => (
                <li key={s.id}>
                  <div className="cred-main">
                    <strong>{s.name}</strong>
                    <code className="snippet-code">{s.command}</code>
                  </div>
                  <button className="icon-btn" title="Modifier" onClick={() => setForm({ ...s })}><Pencil size={14} /></button>
                  <button
                    className="icon-btn"
                    title="Supprimer"
                    onClick={async () => {
                      await api.deleteSnippet(s.id);
                      refresh();
                      onChanged();
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
            {error && <p className="error">{error}</p>}
            <footer className="form-foot">
              <button className="primary" onClick={() => setForm({ name: "", command: "" })}><Plus size={15} /> Nouvelle commande</button>
            </footer>
          </>
        )}
        {form && (
          <form className="form" onSubmit={submit}>
            <label>Nom<input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Espace disque" /></label>
            <label>
              Commande
              <textarea rows={3} required spellCheck={false} value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="df -h" />
            </label>
            {error && <p className="error">{error}</p>}
            <footer>
              <button type="button" className="ghost" onClick={() => setForm(null)}>Retour</button>
              <button className="primary">{form.id ? "Enregistrer" : "Ajouter"}</button>
            </footer>
          </form>
        )}
      </div>
    </Modal>
  );
}
