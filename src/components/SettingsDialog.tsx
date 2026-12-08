import type { Settings } from "../types";
import { Modal } from "./Modal";

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
  onClose: () => void;
}

export function SettingsDialog({ settings, onChange, onClose }: Props) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });
  return (
    <Modal title="Paramètres" onClose={onClose}>
      <div className="form">
        <label>
          Verrouillage automatique du coffre
          <select value={settings.autoLockMinutes} onChange={(e) => set("autoLockMinutes", Number(e.target.value))}>
            {[1, 5, 15, 30, 60].map((m) => <option key={m} value={m}>Après {m} min d'inactivité</option>)}
            <option value={0}>Jamais (déconseillé)</option>
          </select>
        </label>
        <label>
          Taille du texte du terminal : {settings.terminalFontSize} px
          <input type="range" min={10} max={22} value={settings.terminalFontSize} onChange={(e) => set("terminalFontSize", Number(e.target.value))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.confirmCloseSession} onChange={(e) => set("confirmCloseSession", e.target.checked)} />
          Demander confirmation avant de fermer un onglet connecté
        </label>
        <p className="hint">
          Raccourcis : <kbd>Ctrl</kbd>+<kbd>K</kbd> connexion rapide · <kbd>Ctrl</kbd>+<kbd>W</kbd> fermer l'onglet ·{" "}
          <kbd>Ctrl</kbd>+<kbd>Tab</kbd> onglet suivant · <kbd>Ctrl</kbd>+<kbd>L</kbd> verrouiller.
          Dans un terminal, ajoutez <kbd>Maj</kbd> (ces touches servent aussi au shell).
        </p>
        <footer>
          <button className="primary" onClick={onClose}>Fermer</button>
        </footer>
      </div>
    </Modal>
  );
}
