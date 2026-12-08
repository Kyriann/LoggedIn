import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import type { Credential } from "../types";
import { Modal } from "./Modal";

interface Props {
  onClose: () => void;
  onChanged: () => void;
  notify: (msg: string) => void;
}

const empty = { id: undefined as string | undefined, name: "", username: "", password: "", privateKey: "", clearPassword: false, clearKey: false };

/** Identifiants partagés : un compte enregistré une fois, utilisé par plusieurs connexions. */
export function CredentialsDialog({ onClose, onChanged, notify }: Props) {
  const [list, setList] = useState<Credential[]>([]);
  const [form, setForm] = useState<typeof empty | null>(null);
  const [error, setError] = useState<string>();
  const current = list.find((k) => k.id === form?.id);

  const refresh = () => api.listCredentials().then(setList).catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    refresh();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setError(undefined);
    try {
      await api.saveCredential({
        id: form.id,
        name: form.name,
        username: form.username,
        password: form.clearPassword ? "" : form.password || (form.id ? undefined : ""),
        privateKey: form.clearKey ? "" : form.privateKey || undefined,
      });
      notify(form.id ? "Identifiants mis à jour : les connexions liées en profitent." : "Identifiants ajoutés.");
      setForm(null);
      refresh();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const remove = async (k: Credential) => {
    const msg = k.usedBy
      ? `Supprimer « ${k.name} » ? Les ${k.usedBy} connexion(s) liée(s) garderont le nom d'utilisateur mais plus le mot de passe.`
      : `Supprimer « ${k.name} » ?`;
    if (!confirm(msg)) return;
    try {
      await api.deleteCredential(k.id);
      refresh();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const loadKey = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && form) file.text().then((t) => setForm({ ...form, privateKey: t }));
    e.target.value = "";
  };

  return (
    <Modal title="Identifiants partagés" onClose={onClose}>
      <div className="cred-panel">
      <p className="muted small">
        Enregistrez un compte une seule fois (par exemple l'administrateur du domaine) et liez-le à plusieurs connexions. Quand le mot de passe change, vous ne le modifiez qu'ici.
      </p>
      {!form && (
        <>
          <ul className="cred-list">
            {list.length === 0 && <li className="muted empty">Aucun identifiant partagé pour l'instant.</li>}
            {list.map((k) => (
              <li key={k.id}>
                <span className="cred-ico"><KeyRound size={17} /></span>
                <div className="cred-main">
                  <strong>{k.name}</strong>
                  <span className="muted">
                    {k.username || "sans utilisateur"}
                    {k.hasPassword && " · mot de passe"}
                    {k.hasPrivateKey && " · clé SSH"}
                  </span>
                </div>
                <span className="cred-used">{k.usedBy ? `${k.usedBy} connexion${k.usedBy > 1 ? "s" : ""}` : "inutilisé"}</span>
                <button className="icon-btn" title="Modifier" onClick={() => setForm({ ...empty, id: k.id, name: k.name, username: k.username ?? "" })}><Pencil size={14} /></button>
                <button className="icon-btn" title="Supprimer" onClick={() => remove(k)}><Trash2 size={14} /></button>
              </li>
            ))}
          </ul>
          {error && <p className="error">{error}</p>}
          <footer className="form-foot">
            <button className="primary" onClick={() => setForm({ ...empty })}><Plus size={15} /> Nouveaux identifiants</button>
          </footer>
        </>
      )}
      {form && (
        <form className="form" onSubmit={submit}>
          <label>Nom<input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Admin domaine CORP" /></label>
          <div className="row">
            <label className="grow">Utilisateur<input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="CORP\admin" /></label>
            <label className="grow">
              Mot de passe
              <input
                type="password"
                value={form.password}
                disabled={form.clearPassword}
                autoComplete="new-password"
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder={current?.hasPassword ? "•••••• (inchangé)" : "Facultatif"}
              />
            </label>
          </div>
          {current?.hasPassword && (
            <label className="check">
              <input type="checkbox" checked={form.clearPassword} onChange={(e) => setForm({ ...form, clearPassword: e.target.checked })} />
              Supprimer le mot de passe enregistré
            </label>
          )}
          <div className="key-box">
            <div className="key-head">
              <span>Clé privée SSH {current?.hasPrivateKey && !form.privateKey && <em>· enregistrée dans le coffre</em>}</span>
              <label className="link">
                Charger un fichier…
                <input type="file" hidden onChange={loadKey} />
              </label>
            </div>
            <textarea rows={2} value={form.privateKey} disabled={form.clearKey} spellCheck={false} onChange={(e) => setForm({ ...form, privateKey: e.target.value })} placeholder="Facultatif" />
            {current?.hasPrivateKey && (
              <label className="check">
                <input type="checkbox" checked={form.clearKey} onChange={(e) => setForm({ ...form, clearKey: e.target.checked })} />
                Supprimer la clé enregistrée
              </label>
            )}
          </div>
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
