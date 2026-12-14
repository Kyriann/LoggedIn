import { Fingerprint, ShieldCheck } from "lucide-react";
import { Logo } from "./Logo";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import { tr } from "../i18n";

/** Écran de création ou de déverrouillage du coffre. */
export function VaultGate({ exists, onUnlocked }: { exists: boolean; onUnlocked: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [hello, setHello] = useState(false);
  const [common, setCommon] = useState(false);
  useEffect(() => {
    // Même vérification que le cœur Rust à la création : la jauge ne doit
    // jamais afficher « fort » pour un mot de passe qui sera refusé.
    if (exists || password.length < 8) return setCommon(false);
    let stale = false;
    const t = setTimeout(() => api.isCommonPassword(password).then((c) => !stale && setCommon(c)).catch(() => {}), 150);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [exists, password]);
  useEffect(() => {
    if (exists) api.helloStatus().then((s) => setHello(s.available && s.enabled)).catch(() => {});
  }, [exists]);

  const unlockHello = async () => {
    setError(undefined);
    setBusy(true);
    try {
      await api.unlockHello();
      onUnlocked();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    if (!exists && password !== confirm) return setError(tr("Les deux mots de passe ne correspondent pas."));
    setBusy(true);
    try {
      await (exists ? api.unlock(password) : api.create(password));
      onUnlocked();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  // Trop court ou trop courant : le coffre le refusera, la jauge reste au plus bas.
  const strength = password.length < 8 || common ? Math.min(1, password.length) : Math.min(4, Math.floor(password.length / 4) + (/[^a-zA-Z0-9]/.test(password) ? 1 : 0));

  return (
    <div className="gate">
      <form className="gate-card" onSubmit={submit}>
        <Logo size={56} />
        <h1>{exists ? tr("Déverrouiller le coffre") : tr("Créer votre coffre")}</h1>
        <p className="muted">
          {exists
            ? tr("Saisissez votre mot de passe maître pour accéder à vos connexions.")
            : tr("Vos connexions et mots de passe seront chiffrés avec ce mot de passe maître. Il ne peut pas être récupéré : notez-le en lieu sûr.")}
        </p>
        <input type="password" autoFocus placeholder={tr("Mot de passe maître")} value={password} onChange={(e) => setPassword(e.target.value)} />
        {!exists && (
          <>
            <div className="strength">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className={i < strength ? `on s${strength}` : ""} />
              ))}
            </div>
            {common && <p className="strength-hint">{tr("Mot de passe trop courant : il sera refusé.")}</p>}
            <input type="password" placeholder={tr("Confirmer le mot de passe")} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </>
        )}
        {error && <p className="error">{error}</p>}
        <button className="primary wide" disabled={busy || password.length === 0}>
          {busy ? tr("Chiffrement…") : exists ? tr("Déverrouiller") : tr("Créer le coffre")}
        </button>
        {hello && (
          <>
            <div className="gate-or"><span>{tr("ou")}</span></div>
            <button type="button" className="secondary wide hello-btn" disabled={busy} onClick={unlockHello}>
              <Fingerprint size={16} /> {tr("Déverrouiller avec Windows Hello")}
            </button>
          </>
        )}
        <p className="hint">{tr("AES-256-GCM · clé dérivée par Argon2id · rien n'est stocké en clair")}</p>
        <p className="pq-badge" title={tr("Le coffre n'utilise que du chiffrement symétrique 256 bits et une dérivation de clé à mot de passe : un ordinateur quantique (algorithme de Grover) ne ferait que diviser la sécurité par deux, soit encore l'équivalent de 128 bits.")}>
          <ShieldCheck size={13} /> {tr("Résistant aux ordinateurs quantiques")}
        </p>
      </form>
    </div>
  );
}
