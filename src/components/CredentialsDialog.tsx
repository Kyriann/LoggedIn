import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import type { Credential } from "../types";
import { Modal } from "./Modal";
import { PasswordField } from "./PasswordField";
import { tr } from "../i18n";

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
      notify(form.id ? tr("Identifiants mis à jour : les connexions liées en profitent.") : tr("Identifiants ajoutés."));
      setForm(null);
      refresh();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const remove = async (k: Credential) => {
    const msg = k.usedBy
      ? tr("Supprimer « {name} » ? Les {n} connexion(s) liée(s) garderont le nom d'utilisateur mais plus le mot de passe.", { name: k.name, n: k.usedBy })
      : tr("Supprimer « {name} » ?", { name: k.name });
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
    <Modal title={tr("Identifiants partagés")} onClose={onClose}>
      <div className="cred-panel">
      <p className="muted small">
        {tr("Enregistrez un compte une seule fois (par exemple l'administrateur du domaine) et liez-le à plusieurs connexions. Quand le mot de passe change, vous ne le modifiez qu'ici.")}
      </p>
      {!form && (
        <>
          <ul className="cred-list">
            {list.length === 0 && <li className="muted empty">{tr("Aucun identifiant partagé pour l'instant.")}</li>}
            {list.map((k) => (
              <li key={k.id}>
                <span className="cred-ico"><KeyRound size={17} /></span>
                <div className="cred-main">
                  <strong>{k.name}</strong>
                  <span className="muted">
                    {k.username || tr("sans utilisateur")}
                    {k.hasPassword && " · mot de passe"}
                    {k.hasPrivateKey && tr(" · clé SSH")}
                  </span>
                </div>
                <span className="cred-used">{k.usedBy ? tr(k.usedBy > 1 ? "{n} connexions" : "{n} connexion", { n: k.usedBy }) : tr("inutilisé")}</span>
                <button className="icon-btn" title={tr("Modifier")} onClick={() => setForm({ ...empty, id: k.id, name: k.name, username: k.username ?? "" })}><Pencil size={14} /></button>
                <button className="icon-btn" title={tr("Supprimer")} onClick={() => remove(k)}><Trash2 size={14} /></button>
              </li>
            ))}
          </ul>
          {error && <p className="error">{error}</p>}
          <footer className="form-foot">
            <button className="primary" onClick={() => setForm({ ...empty })}><Plus size={15} /> {tr("Nouveaux identifiants")}</button>
          </footer>
        </>
      )}
      {form && (
        <form className="form" onSubmit={submit}>
          <label>{tr("Nom")}<input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={tr("Admin domaine CORP")} /></label>
          <div className="row">
            <label className="grow">{tr("Utilisateur")}<input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="CORP\admin" /></label>
            <label className="grow">
              {tr("Mot de passe")}
              <PasswordField value={form.password} disabled={form.clearPassword} onChange={(v) => setForm({ ...form, password: v })} placeholder={current?.hasPassword ? tr("•••••• (inchangé)") : tr("Facultatif")} />
            </label>
          </div>
          {current?.hasPassword && (
            <label className="check">
              <input type="checkbox" checked={form.clearPassword} onChange={(e) => setForm({ ...form, clearPassword: e.target.checked })} />
              {tr("Supprimer le mot de passe enregistré")}
            </label>
          )}
          <div className="key-box">
            <div className="key-head">
              <span>{tr("Clé privée SSH")} {current?.hasPrivateKey && !form.privateKey && <em>{tr("· enregistrée dans le coffre")}</em>}</span>
              <label className="link">
                {tr("Charger un fichier…")}
                <input type="file" hidden onChange={loadKey} />
              </label>
            </div>
            <textarea rows={2} value={form.privateKey} disabled={form.clearKey} spellCheck={false} onChange={(e) => setForm({ ...form, privateKey: e.target.value })} placeholder={tr("Facultatif")} />
            {current?.hasPrivateKey && (
              <label className="check">
                <input type="checkbox" checked={form.clearKey} onChange={(e) => setForm({ ...form, clearKey: e.target.checked })} />
                {tr("Supprimer la clé enregistrée")}
              </label>
            )}
          </div>
          {error && <p className="error">{error}</p>}
          <footer>
            <button type="button" className="ghost" onClick={() => setForm(null)}>{tr("Retour")}</button>
            <button className="primary">{form.id ? tr("Enregistrer") : tr("Ajouter")}</button>
          </footer>
        </form>
      )}
      </div>
    </Modal>
  );
}
