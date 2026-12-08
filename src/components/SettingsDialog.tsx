import { Eye, Monitor, Palette, Shield, SlidersHorizontal, SquareTerminal } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, defaultSettings, errorMessage } from "../api";
import type { HelloStatus, RdpOptions, Settings } from "../types";
import { Modal } from "./Modal";
import { APP_VERSION, checkForUpdate } from "../updater";

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
  onClose: () => void;
  notify: (msg: string) => void;
}

const SECTIONS = [
  ["general", SlidersHorizontal, "Général"],
  ["appearance", Palette, "Apparence"],
  ["terminal", SquareTerminal, "Terminal et SSH"],
  ["rdp", Monitor, "Bureau à distance"],
  ["vnc", Eye, "VNC"],
  ["security", Shield, "Sécurité"],
] as const;
type Section = (typeof SECTIONS)[number][0];

const ACCENTS = ["#7c5cff", "#22d3ee", "#34d399", "#f59e0b", "#f43f5e", "#3b82f6"];
const FONTS: [string, string][] = [
  ['"Cascadia Code", "JetBrains Mono", Consolas, monospace', "Cascadia Code"],
  ['"JetBrains Mono", Consolas, monospace', "JetBrains Mono"],
  ['Consolas, "Courier New", monospace', "Consolas"],
  ['"Fira Code", Consolas, monospace', "Fira Code"],
  ['"Courier New", monospace', "Courier New"],
];
const RESOLUTIONS: [string, string][] = [
  ["0x0", "Automatique (taille de la fenêtre)"],
  ["1920x1080", "1920 × 1080"],
  ["1600x900", "1600 × 900"],
  ["1366x768", "1366 × 768"],
  ["1280x720", "1280 × 720"],
  ["1024x768", "1024 × 768"],
];

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setting">
      <div>
        <div className="setting-label">{label}</div>
        {hint && <div className="setting-hint">{hint}</div>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={value} className={`toggle${value ? " on" : ""}`} onClick={() => onChange(!value)} />;
}

export function SettingsDialog({ settings, onChange, onClose, notify }: Props) {
  const [section, setSection] = useState<Section>("general");
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });
  const setRdp = <K extends keyof RdpOptions>(k: K, v: RdpOptions[K]) => onChange({ ...settings, rdp: { ...settings.rdp, [k]: v } });

  return (
    <Modal title="Paramètres" onClose={onClose} wide>
      <div className="settings">
        <nav className="settings-nav">
          {SECTIONS.map(([id, Icon, label]) => (
            <button key={id} className={section === id ? "on" : ""} onClick={() => setSection(id)}>
              <span className="settings-icon"><Icon size={16} /></span>
              {label}
            </button>
          ))}
          <button className="reset" onClick={() => onChange({ ...defaultSettings })}>Rétablir les valeurs par défaut</button>
        </nav>

        <div className="settings-body">
          {section === "general" && (
            <>
              <h3>Général</h3>
              <Row label="Rouvrir les onglets au démarrage" hint="Les onglets ouverts sont rouverts après le déverrouillage (sans se reconnecter).">
                <Toggle value={settings.restoreTabs} onChange={(v) => set("restoreTabs", v)} />
              </Row>
              <Row label="Confirmer la fermeture d'une session" hint="Avant de fermer un onglet encore connecté.">
                <Toggle value={settings.confirmCloseSession} onChange={(v) => set("confirmCloseSession", v)} />
              </Row>
              <Row label="Panneau d'informations" hint="Affiché à droite par défaut.">
                <Toggle value={settings.showInfoPanel} onChange={(v) => set("showInfoPanel", v)} />
              </Row>
              <Row label="Vérifier la disponibilité des serveurs" hint="Un point vert ou rouge dans l'arbre, mis à jour chaque minute.">
                <Toggle value={settings.checkAvailability} onChange={(v) => set("checkAvailability", v)} />
              </Row>
              <Row label="Rechercher les mises à jour au démarrage" hint={`Version installée : ${APP_VERSION}. Les mises à jour sont signées et vérifiées avant installation.`}>
                <span className="row">
                  <UpdateNow notify={notify} />
                  <Toggle value={settings.autoUpdate} onChange={(v) => set("autoUpdate", v)} />
                </span>
              </Row>
              <div className="shortcuts">
                <h4>Raccourcis clavier</h4>
                <p><kbd>Ctrl</kbd>+<kbd>K</kbd> connexion rapide</p>
                <p><kbd>Ctrl</kbd>+<kbd>W</kbd> fermer l'onglet</p>
                <p><kbd>Ctrl</kbd>+<kbd>Tab</kbd> onglet suivant</p>
                <p><kbd>Ctrl</kbd>+<kbd>L</kbd> verrouiller le coffre</p>
                <p className="muted">Dans un terminal, ajoutez <kbd>Maj</kbd> : ces touches servent aussi au shell.</p>
              </div>
            </>
          )}

          {section === "appearance" && (
            <>
              <h3>Apparence</h3>
              <Row label="Thème">
                <div className="segmented">
                  {([["dark", "Sombre"], ["light", "Clair"], ["system", "Système"]] as const).map(([v, l]) => (
                    <button key={v} className={settings.theme === v ? "on" : ""} onClick={() => set("theme", v)}>{l}</button>
                  ))}
                </div>
              </Row>
              <Row label="Couleur d'accent">
                <div className="swatches">
                  {ACCENTS.map((c) => (
                    <button key={c} className={settings.accent === c ? "on" : ""} style={{ background: c }} onClick={() => set("accent", c)} title={c} />
                  ))}
                </div>
              </Row>
              <Row label={`Taille de l'interface : ${settings.uiScale} %`}>
                <input type="range" min={85} max={130} step={5} value={settings.uiScale} onChange={(e) => set("uiScale", Number(e.target.value))} />
              </Row>
            </>
          )}

          {section === "terminal" && (
            <>
              <h3>Terminal et SSH</h3>
              <Row label="Police">
                <select value={settings.terminalFontFamily} onChange={(e) => set("terminalFontFamily", e.target.value)}>
                  {FONTS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
                </select>
              </Row>
              <Row label={`Taille du texte : ${settings.terminalFontSize} px`}>
                <input type="range" min={10} max={22} value={settings.terminalFontSize} onChange={(e) => set("terminalFontSize", Number(e.target.value))} />
              </Row>
              <Row label="Curseur">
                <div className="segmented">
                  {([["block", "Bloc"], ["bar", "Barre"], ["underline", "Souligné"]] as const).map(([v, l]) => (
                    <button key={v} className={settings.cursorStyle === v ? "on" : ""} onClick={() => set("cursorStyle", v)}>{l}</button>
                  ))}
                </div>
              </Row>
              <Row label="Curseur clignotant"><Toggle value={settings.cursorBlink} onChange={(v) => set("cursorBlink", v)} /></Row>
              <Row label="Historique (lignes)">
                <select value={settings.scrollback} onChange={(e) => set("scrollback", Number(e.target.value))}>
                  {[1000, 5000, 10000, 50000].map((n) => <option key={n} value={n}>{n.toLocaleString("fr-FR")}</option>)}
                </select>
              </Row>
              <Row label="Copier à la sélection" hint="Le texte sélectionné est copié automatiquement.">
                <Toggle value={settings.copyOnSelect} onChange={(v) => set("copyOnSelect", v)} />
              </Row>
              <Row label="Coller avec le clic droit"><Toggle value={settings.rightClickPaste} onChange={(v) => set("rightClickPaste", v)} /></Row>
              <Row label="Keepalive SSH" hint="Maintient la connexion ouverte à travers les pare-feu.">
                <select value={settings.sshKeepalive} onChange={(e) => set("sshKeepalive", Number(e.target.value))}>
                  <option value={0}>Désactivé</option>
                  {[15, 30, 60, 120].map((n) => <option key={n} value={n}>Toutes les {n} s</option>)}
                </select>
              </Row>
              <Row label="Délai de connexion">
                <select value={settings.sshTimeout} onChange={(e) => set("sshTimeout", Number(e.target.value))}>
                  {[5, 10, 15, 30, 60].map((n) => <option key={n} value={n}>{n} secondes</option>)}
                </select>
              </Row>
            </>
          )}

          {section === "rdp" && (
            <>
              <h3>Bureau à distance (RDP)</h3>
              <Row label="Affichage" hint="Dans l'onglet : client intégré à LoggedIn. Fenêtre Windows : client Bureau à distance (mstsc).">
                <div className="segmented">
                  {([["embedded", "Dans l'onglet"], ["external", "Fenêtre Windows"]] as const).map(([v, l]) => (
                    <button key={v} className={settings.rdpMode === v ? "on" : ""} onClick={() => set("rdpMode", v)}>{l}</button>
                  ))}
                </div>
              </Row>
              <p className="settings-sub">Options de la fenêtre Windows</p>
              <Row label="Plein écran"><Toggle value={settings.rdp.fullscreen} onChange={(v) => setRdp("fullscreen", v)} /></Row>
              <Row label="Résolution">
                <select
                  value={`${settings.rdp.width}x${settings.rdp.height}`}
                  onChange={(e) => {
                    const [w, h] = e.target.value.split("x").map(Number);
                    onChange({ ...settings, rdp: { ...settings.rdp, width: w, height: h } });
                  }}
                >
                  {RESOLUTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Row>
              <Row label="Utiliser tous les écrans"><Toggle value={settings.rdp.multimon} onChange={(v) => setRdp("multimon", v)} /></Row>
              <Row label="Partager le presse-papiers"><Toggle value={settings.rdp.clipboard} onChange={(v) => setRdp("clipboard", v)} /></Row>
              <Row label="Partager les lecteurs locaux"><Toggle value={settings.rdp.drives} onChange={(v) => setRdp("drives", v)} /></Row>
              <Row label="Partager les imprimantes"><Toggle value={settings.rdp.printers} onChange={(v) => setRdp("printers", v)} /></Row>
              <Row label="Son">
                <div className="segmented">
                  {([["local", "Sur ce PC"], ["remote", "Sur le serveur"], ["off", "Coupé"]] as const).map(([v, l]) => (
                    <button key={v} className={settings.rdp.audio === v ? "on" : ""} onClick={() => setRdp("audio", v)}>{l}</button>
                  ))}
                </div>
              </Row>
              <Row label="Session d'administration" hint="Équivalent de mstsc /admin.">
                <Toggle value={settings.rdp.admin} onChange={(v) => setRdp("admin", v)} />
              </Row>
            </>
          )}

          {section === "vnc" && (
            <>
              <h3>VNC</h3>
              <Row label="Adapter à la fenêtre" hint="Sinon, affichage à taille réelle avec défilement.">
                <Toggle value={settings.vncScale} onChange={(v) => set("vncScale", v)} />
              </Row>
              <Row label="Lecture seule" hint="Regarder l'écran sans envoyer clavier ni souris.">
                <Toggle value={settings.vncViewOnly} onChange={(v) => set("vncViewOnly", v)} />
              </Row>
              <Row label={`Qualité d'image : ${settings.vncQuality}/9`}>
                <input type="range" min={0} max={9} value={settings.vncQuality} onChange={(e) => set("vncQuality", Number(e.target.value))} />
              </Row>
              <Row label={`Compression : ${settings.vncCompression}/9`} hint="Plus élevée = moins de bande passante, plus de calcul.">
                <input type="range" min={0} max={9} value={settings.vncCompression} onChange={(e) => set("vncCompression", Number(e.target.value))} />
              </Row>
              <Row label="Session partagée" hint="Ne pas déconnecter les autres personnes connectées.">
                <Toggle value={settings.vncShared} onChange={(v) => set("vncShared", v)} />
              </Row>
            </>
          )}

          {section === "security" && (
            <>
              <h3>Sécurité</h3>
              <Row label="Verrouillage automatique">
                <select value={settings.autoLockMinutes} onChange={(e) => set("autoLockMinutes", Number(e.target.value))}>
                  {[1, 5, 15, 30, 60].map((m) => <option key={m} value={m}>Après {m} min d'inactivité</option>)}
                  <option value={0}>Jamais (déconseillé)</option>
                </select>
              </Row>
              <Row label="Verrouiller quand la fenêtre est réduite">
                <Toggle value={settings.lockOnMinimize} onChange={(v) => set("lockOnMinimize", v)} />
              </Row>
              <HelloSetting notify={notify} />
              <ChangePassword notify={notify} />
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

function UpdateNow({ notify }: { notify: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const u = await checkForUpdate();
      if (!u) notify("LoggedIn est à jour.");
      else {
        notify(`Version ${u.version} trouvée : téléchargement puis redémarrage…`);
        await u.install(() => {});
      }
    } catch (e) {
      notify(`Recherche impossible : ${errorMessage(e)}`);
    }
    setBusy(false);
  };
  return <button type="button" className="secondary small" disabled={busy} onClick={run}>{busy ? "Recherche…" : "Rechercher maintenant"}</button>;
}

function HelloSetting({ notify }: { notify: (msg: string) => void }) {
  const [status, setStatus] = useState<HelloStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    api.helloStatus().then(setStatus).catch(() => setStatus({ available: false, enabled: false }));
  }, []);
  const toggle = async (on: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      await (on ? api.helloEnable() : api.helloDisable());
      setStatus((s) => s && { ...s, enabled: on });
      notify(on ? "Windows Hello activé : vous pourrez déverrouiller le coffre sans le mot de passe maître." : "Windows Hello désactivé.");
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };
  return (
    <>
      <Row
        label="Déverrouiller avec Windows Hello"
        hint={
          status && !status.available
            ? "Non disponible : Windows Hello (visage, empreinte ou code PIN) n'est pas configuré sur cet appareil."
            : "Visage, empreinte ou code PIN. La clé du coffre est protégée par le module de sécurité (TPM) de ce PC ; le mot de passe maître reste utilisable."
        }
      >
        <Toggle value={!!status?.enabled} onChange={(v) => !busy && status?.available && toggle(v)} />
      </Row>
      {error && <p className="error">{error}</p>}
    </>
  );
}

function ChangePassword({ notify }: { notify: (msg: string) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    if (next !== confirm) return setError("Les deux nouveaux mots de passe ne correspondent pas.");
    setBusy(true);
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      notify("Mot de passe maître changé : le coffre a été rechiffré. Réactivez Windows Hello si vous l'utilisiez.");
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  return (
    <form className="change-pw" onSubmit={submit}>
      <h4>Changer le mot de passe maître</h4>
      <input type="password" placeholder="Mot de passe actuel" value={current} onChange={(e) => setCurrent(e.target.value)} />
      <div className="row">
        <input className="grow" type="password" placeholder="Nouveau mot de passe" value={next} onChange={(e) => setNext(e.target.value)} />
        <input className="grow" type="password" placeholder="Confirmer" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
      {error && <p className="error">{error}</p>}
      <button className="secondary" disabled={busy || !current || !next}>{busy ? "Rechiffrement…" : "Changer le mot de passe"}</button>
    </form>
  );
}
