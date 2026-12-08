import { Check, Eye, EyeOff, WandSparkles } from "lucide-react";
import { useState } from "react";
import { tr } from "../i18n";

const SETS = {
  lower: "abcdefghijkmnopqrstuvwxyz",
  upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",
  digits: "23456789",
  symbols: "!#$%&*+-=?@^_",
};

/** Mot de passe aléatoire (générateur cryptographique), avec au moins un caractère de chaque famille. */
export function generatePassword(length = 20): string {
  const all = Object.values(SETS).join("");
  const pick = (set: string) => {
    // Tirage sans biais : on rejette les valeurs au-delà du plus grand multiple.
    const max = Math.floor(256 / set.length) * set.length;
    const b = new Uint8Array(1);
    do crypto.getRandomValues(b);
    while (b[0] >= max);
    return set[b[0] % set.length];
  };
  const chars = [...Object.values(SETS).map(pick), ...Array.from({ length: length - 4 }, () => pick(all))];
  // Mélange de Fisher-Yates
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

interface Props {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

/** Champ mot de passe avec affichage et générateur. Le mot de passe généré est copié dans le presse-papiers. */
export function PasswordField({ value, onChange, placeholder, disabled }: Props) {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const generate = () => {
    const p = generatePassword();
    onChange(p);
    setVisible(true);
    navigator.clipboard
      .writeText(p)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };
  return (
    <span className="pw-field">
      <input
        type={visible ? "text" : "password"}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="new-password"
        spellCheck={false}
      />
      <button type="button" className="pw-btn" title={visible ? tr("Masquer") : tr("Afficher")} disabled={disabled} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff size={14} /> : <Eye size={14} />}
      </button>
      <button type="button" className="pw-btn" title={tr("Générer un mot de passe fort (20 caractères, copié dans le presse-papiers)")} disabled={disabled} onClick={generate}>
        {copied ? <Check size={14} /> : <WandSparkles size={14} />}
      </button>
    </span>
  );
}
