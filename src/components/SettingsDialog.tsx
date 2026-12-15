import { Compass, Eye, Monitor, Palette, Shield, SlidersHorizontal, SquareTerminal } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, defaultSettings, errorMessage } from "../api";
import type { HelloStatus, RdpOptions, Settings } from "../types";
import { Modal } from "./Modal";
import { APP_VERSION, checkForUpdate, isPortable, UPDATE_INTERVALS, updateInterval } from "../updater";
import { lang, tr } from "../i18n";

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
  onClose: () => void;
  notify: (msg: string) => void;
  onStartTour: () => void;
}

const SECTIONS = [
  ["general", SlidersHorizontal, tr("Général")],
  ["appearance", Palette, tr("Apparence")],
  ["terminal", SquareTerminal, tr("Terminal et SSH")],
  ["rdp", Monitor, tr("Bureau à distance")],
  ["vnc", Eye, "VNC"],
  ["security", Shield, tr("Sécurité")],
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
  ["0x0", tr("Automatique (taille de la fenêtre)")],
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

export function SettingsDialog({ settings, onChange, onClose, notify, onStartTour }: Props) {
  const [section, setSection] = useState<Section>("general");
  const [portable, setPortable] = useState(false);
  useEffect(() => {
    isPortable().then(setPortable);
  }, []);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });
  const setRdp = <K extends keyof RdpOptions>(k: K, v: RdpOptions[K]) => onChange({ ...settings, rdp: { ...settings.rdp, [k]: v } });

  return (
    <Modal title={tr("Paramètres")} onClose={onClose} wide>
      <div className="settings">
        <nav className="settings-nav">
          {SECTIONS.map(([id, Icon, label]) => (
            <button key={id} className={section === id ? "on" : ""} onClick={() => setSection(id)}>
              <span className="settings-icon"><Icon size={16} /></span>
              {label}
            </button>
          ))}
          <button className="reset" onClick={() => onChange({ ...defaultSettings })}>{tr("Rétablir les valeurs par défaut")}</button>
        </nav>

        <div className="settings-body">
          {section === "general" && (
            <>
              <h3>{tr("Général")}</h3>
              <Row label={tr("Langue")} hint={tr("L'interface se recharge ; le coffre reste déverrouillé.")}>
                <div className="segmented">
                  {(["fr", "en"] as const).map((l) => (
                    <button
                      key={l}
                      className={lang === l ? "on" : ""}
                      onClick={() => {
                        if (l === lang) return;
                        onChange({ ...settings, language: l });
                        setTimeout(() => location.reload(), 50);
                      }}
                    >
                      {l === "fr" ? "Français" : "English"}
                    </button>
                  ))}
                </div>
              </Row>
              <Row label={tr("Rouvrir les onglets au démarrage")} hint={tr("Les onglets ouverts sont rouverts après le déverrouillage (sans se reconnecter).")}>
                <Toggle value={settings.restoreTabs} onChange={(v) => set("restoreTabs", v)} />
              </Row>
              <Row label={tr("Confirmer la fermeture d'une session")} hint={tr("Avant de fermer un onglet encore connecté.")}>
                <Toggle value={settings.confirmCloseSession} onChange={(v) => set("confirmCloseSession", v)} />
              </Row>
              <Row label={tr("Panneau d'informations")} hint={tr("Affiché à droite par défaut.")}>
                <Toggle value={settings.showInfoPanel} onChange={(v) => set("showInfoPanel", v)} />
              </Row>
              <Row label={tr("Vérifier la disponibilité des serveurs")} hint={tr("Un point vert ou rouge dans l'arbre, mis à jour chaque minute.")}>
                <Toggle value={settings.checkAvailability} onChange={(v) => set("checkAvailability", v)} />
              </Row>
              <Row
                label={tr("Rechercher les mises à jour au démarrage")}
                hint={
                  portable
                    ? tr("Version portable {v} : vos données sont dans le dossier LoggedIn-data, à côté de LoggedIn.exe. Une nouvelle version se télécharge depuis la page des versions.", { v: APP_VERSION })
                    : tr("Version installée : {v}. Les mises à jour sont signées et vérifiées avant installation.", { v: APP_VERSION })
                }
              >
                <span className="row">
                  <UpdateNow notify={notify} />
                  <Toggle value={settings.autoUpdate} onChange={(v) => set("autoUpdate", v)} />
                </span>
              </Row>
              {settings.autoUpdate && (
                <Row label={tr("Vérifier aussi pendant l'utilisation")} hint={tr("Une nouvelle version est proposée dans la même fenêtre qu'au démarrage, dès que vous faites une pause. « Plus tard » ne la repropose plus jusqu'au prochain lancement.")}>
                  <select value={updateInterval(settings.updateCheckMinutes)} onChange={(e) => set("updateCheckMinutes", Number(e.target.value))}>
                    {UPDATE_INTERVALS.map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? tr("Non, au démarrage seulement") : n < 60 ? tr("Toutes les {n} minutes", { n }) : n === 60 ? tr("Toutes les heures") : tr("Toutes les {n} heures", { n: n / 60 })}
                      </option>
                    ))}
                  </select>
                </Row>
              )}
              <Row label={tr("Visite guidée")} hint={tr("Revoir la présentation de l'interface affichée au premier lancement.")}>
                <button className="ghost bordered" onClick={onStartTour}><Compass size={14} /> {tr("Relancer la visite")}</button>
              </Row>
              <div className="shortcuts">
                <h4>{tr("Raccourcis clavier")}</h4>
                <p><kbd>Ctrl</kbd>+<kbd>K</kbd> {tr("connexion rapide")}</p>
                <p><kbd>Ctrl</kbd>+<kbd>W</kbd> {tr("fermer l'onglet")}</p>
                <p><kbd>Ctrl</kbd>+<kbd>Tab</kbd> {tr("onglet suivant")}</p>
                <p><kbd>Ctrl</kbd>+<kbd>L</kbd> {tr("verrouiller le coffre")}</p>
                <p className="muted">{tr("Dans un terminal, ajoutez")} <kbd>{tr("Maj")}</kbd> {tr(": ces touches servent aussi au shell.")}</p>
              </div>
            </>
          )}

          {section === "appearance" && (
            <>
              <h3>{tr("Apparence")}</h3>
              <Row label={tr("Thème")}>
                <div className="segmented">
                  {([["dark", tr("Sombre")], ["light", tr("Clair")], ["system", tr("Système")]] as const).map(([v, l]) => (
                    <button key={v} className={settings.theme === v ? "on" : ""} onClick={() => set("theme", v)}>{l}</button>
                  ))}
                </div>
              </Row>
              <Row label={tr("Couleur d'accent")}>
                <div className="swatches">
                  {ACCENTS.map((c) => (
                    <button key={c} className={settings.accent === c ? "on" : ""} style={{ background: c }} onClick={() => set("accent", c)} title={c} />
                  ))}
                </div>
              </Row>
              <Row label={tr("Taille de l'interface : {n} %", { n: settings.uiScale })}>
                <input type="range" min={85} max={130} step={5} value={settings.uiScale} onChange={(e) => set("uiScale", Number(e.target.value))} />
              </Row>
            </>
          )}

          {section === "terminal" && (
            <>
              <h3>{tr("Terminal et SSH")}</h3>
              <Row label={tr("Police")}>
                <select value={settings.terminalFontFamily} onChange={(e) => set("terminalFontFamily", e.target.value)}>
                  {FONTS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
                </select>
              </Row>
              <Row label={tr("Taille du texte : {n} px", { n: settings.terminalFontSize })}>
                <input type="range" min={10} max={22} value={settings.terminalFontSize} onChange={(e) => set("terminalFontSize", Number(e.target.value))} />
              </Row>
              <Row label={tr("Curseur")}>
                <div className="segmented">
                  {([["block", tr("Bloc")], ["bar", tr("Barre")], ["underline", tr("Souligné")]] as const).map(([v, l]) => (
                    <button key={v} className={settings.cursorStyle === v ? "on" : ""} onClick={() => set("cursorStyle", v)}>{l}</button>
                  ))}
                </div>
              </Row>
              <Row label={tr("Curseur clignotant")}><Toggle value={settings.cursorBlink} onChange={(v) => set("cursorBlink", v)} /></Row>
              <Row label={tr("Historique (lignes)")}>
                <select value={settings.scrollback} onChange={(e) => set("scrollback", Number(e.target.value))}>
                  {[1000, 5000, 10000, 50000].map((n) => <option key={n} value={n}>{n.toLocaleString(lang === "en" ? "en-GB" : "fr-FR")}</option>)}
                </select>
              </Row>
              <Row label={tr("Copier à la sélection")} hint={tr("Le texte sélectionné est copié automatiquement.")}>
                <Toggle value={settings.copyOnSelect} onChange={(v) => set("copyOnSelect", v)} />
              </Row>
              <Row label={tr("Coller avec le clic droit")}><Toggle value={settings.rightClickPaste} onChange={(v) => set("rightClickPaste", v)} /></Row>
              <Row label={tr("Keepalive SSH")} hint={tr("Maintient la connexion ouverte à travers les pare-feu.")}>
                <select value={settings.sshKeepalive} onChange={(e) => set("sshKeepalive", Number(e.target.value))}>
                  <option value={0}>{tr("Désactivé")}</option>
                  {[15, 30, 60, 120].map((n) => <option key={n} value={n}>{tr("Toutes les {n} s", { n })}</option>)}
                </select>
              </Row>
              <Row label={tr("Agent SSH")} hint={tr("Essaie les clés de l'agent OpenSSH de Windows ou de Pageant. Les clés restent dans l'agent, il n'est jamais transmis au serveur.")}>
                <Toggle value={settings.sshAgent} onChange={(v) => set("sshAgent", v)} />
              </Row>
              <Row label={tr("Délai de connexion")}>
                <select value={settings.sshTimeout} onChange={(e) => set("sshTimeout", Number(e.target.value))}>
                  {[5, 10, 15, 30, 60].map((n) => <option key={n} value={n}>{tr("{n} secondes", { n })}</option>)}
                </select>
              </Row>
            </>
          )}

          {section === "rdp" && (
            <>
              <h3>{tr("Bureau à distance (RDP)")}</h3>
              <Row label={tr("Affichage")} hint={tr("Dans l'onglet : client intégré à LoggedIn. Fenêtre Windows : client Bureau à distance (mstsc).")}>
                <div className="segmented">
                  {([["embedded", tr("Dans l'onglet")], ["external", tr("Fenêtre Windows")]] as const).map(([v, l]) => (
                    <button key={v} className={settings.rdpMode === v ? "on" : ""} onClick={() => set("rdpMode", v)}>{l}</button>
                  ))}
                </div>
              </Row>
              <Row label={tr("Partager le presse-papiers")} hint={tr("Copier-coller de texte, d'images et de fichiers entre ce PC et le serveur, dans l'onglet comme dans la fenêtre Windows. À désactiver pour un serveur non fiable.")}><Toggle value={settings.rdp.clipboard} onChange={(v) => setRdp("clipboard", v)} /></Row>
              <Row label={tr("Son")} hint={tr("Le son du serveur est joué sur ce PC, dans l'onglet comme dans la fenêtre Windows.")}>
                <div className="segmented">
                  {([["local", tr("Sur ce PC")], ["remote", tr("Sur le serveur")], ["off", tr("Coupé")]] as const).map(([v, l]) => (
                    <button key={v} className={settings.rdp.audio === v ? "on" : ""} onClick={() => setRdp("audio", v)}>{l}</button>
                  ))}
                </div>
              </Row>
              <Row label={tr("Partager les lecteurs locaux")} hint={tr("Le serveur peut lire et modifier les fichiers de vos lecteurs (C:, D:, clés USB…). À réserver aux serveurs de confiance.")}><Toggle value={settings.rdp.drives} onChange={(v) => setRdp("drives", v)} /></Row>
              <Row label={tr("Partager les imprimantes")} hint={tr("Dans l'onglet, l'imprimante par défaut de ce PC ; dans la fenêtre Windows, toutes.")}><Toggle value={settings.rdp.printers} onChange={(v) => setRdp("printers", v)} /></Row>
              <Row label={tr("Afficher le fond d'écran")} hint={tr("Désactivé par défaut : l'affichage est plus fluide.")}><Toggle value={settings.rdp.wallpaper} onChange={(v) => setRdp("wallpaper", v)} /></Row>
              <p className="settings-sub">{tr("Options de la fenêtre Windows")}</p>
              <Row label={tr("Plein écran")}><Toggle value={settings.rdp.fullscreen} onChange={(v) => setRdp("fullscreen", v)} /></Row>
              <Row label={tr("Résolution")}>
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
              <Row label={tr("Utiliser tous les écrans")}><Toggle value={settings.rdp.multimon} onChange={(v) => setRdp("multimon", v)} /></Row>
              <Row label={tr("Session d'administration")} hint={tr("Équivalent de mstsc /admin.")}>
                <Toggle value={settings.rdp.admin} onChange={(v) => setRdp("admin", v)} />
              </Row>
            </>
          )}

          {section === "vnc" && (
            <>
              <h3>VNC</h3>
              <Row label={tr("Adapter à la fenêtre")} hint={tr("Sinon, affichage à taille réelle avec défilement.")}>
                <Toggle value={settings.vncScale} onChange={(v) => set("vncScale", v)} />
              </Row>
              <Row label={tr("Lecture seule")} hint={tr("Regarder l'écran sans envoyer clavier ni souris.")}>
                <Toggle value={settings.vncViewOnly} onChange={(v) => set("vncViewOnly", v)} />
              </Row>
              <Row label={tr("Qualité d'image : {q}/9", { q: settings.vncQuality })}>
                <input type="range" min={0} max={9} value={settings.vncQuality} onChange={(e) => set("vncQuality", Number(e.target.value))} />
              </Row>
              <Row label={tr("Compression : {n}/9", { n: settings.vncCompression })} hint={tr("Plus élevée = moins de bande passante, plus de calcul.")}>
                <input type="range" min={0} max={9} value={settings.vncCompression} onChange={(e) => set("vncCompression", Number(e.target.value))} />
              </Row>
              <Row label={tr("Session partagée")} hint={tr("Ne pas déconnecter les autres personnes connectées.")}>
                <Toggle value={settings.vncShared} onChange={(v) => set("vncShared", v)} />
              </Row>
            </>
          )}

          {section === "security" && (
            <>
              <h3>{tr("Sécurité")}</h3>
              <Row label={tr("Verrouillage automatique")}>
                <select value={settings.autoLockMinutes} onChange={(e) => set("autoLockMinutes", Number(e.target.value))}>
                  {[1, 5, 15, 30, 60].map((m) => <option key={m} value={m}>{tr("Après {m} min d'inactivité", { m })}</option>)}
                  <option value={0}>{tr("Jamais (déconseillé)")}</option>
                </select>
              </Row>
              <Row label={tr("Verrouiller quand la fenêtre est réduite")}>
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
      if (!u) notify(tr("LoggedIn est à jour."));
      else if (u.portable) {
        notify(tr("Version {v} disponible : téléchargez le nouveau zip portable.", { v: u.version }));
        await u.install(() => {});
      } else {
        notify(tr("Version {v} trouvée : téléchargement puis redémarrage…", { v: u.version }));
        await u.install(() => {});
      }
    } catch (e) {
      notify(`Recherche impossible : ${errorMessage(e)}`);
    }
    setBusy(false);
  };
  return <button type="button" className="secondary small" disabled={busy} onClick={run}>{busy ? tr("Recherche…") : tr("Rechercher maintenant")}</button>;
}

function HelloSetting({ notify }: { notify: (msg: string) => void }) {
  const [status, setStatus] = useState<HelloStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    api.helloStatus().then(setStatus).catch(() => setStatus({ available: false, enabled: false, portable: false }));
  }, []);
  const toggle = async (on: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      await (on ? api.helloEnable() : api.helloDisable());
      setStatus((s) => s && { ...s, enabled: on });
      notify(on ? tr("Windows Hello activé : vous pourrez déverrouiller le coffre sans le mot de passe maître.") : tr("Windows Hello désactivé."));
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };
  return (
    <>
      <Row
        label={tr("Déverrouiller avec Windows Hello")}
        hint={
          status?.portable
            ? tr("Non disponible dans la version portable : la clé resterait liée à un seul PC. Utilisez le mot de passe maître.")
            : status && !status.available
            ? tr("Non disponible : Windows Hello (visage, empreinte ou code PIN) n'est pas configuré sur cet appareil.")
            : tr("Visage, empreinte ou code PIN. La clé du coffre est protégée par le module de sécurité (TPM) de ce PC ; le mot de passe maître reste utilisable.")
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
    if (next !== confirm) return setError(tr("Les deux nouveaux mots de passe ne correspondent pas."));
    setBusy(true);
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      notify(tr("Mot de passe maître changé : le coffre a été rechiffré. Réactivez Windows Hello si vous l'utilisiez."));
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  return (
    <form className="change-pw" onSubmit={submit}>
      <h4>{tr("Changer le mot de passe maître")}</h4>
      <input type="password" placeholder={tr("Mot de passe actuel")} value={current} onChange={(e) => setCurrent(e.target.value)} />
      <div className="row">
        <input className="grow" type="password" placeholder={tr("Nouveau mot de passe")} value={next} onChange={(e) => setNext(e.target.value)} />
        <input className="grow" type="password" placeholder={tr("Confirmer")} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
      {error && <p className="error">{error}</p>}
      <button className="secondary" disabled={busy || !current || !next}>{busy ? tr("Rechiffrement…") : tr("Changer le mot de passe")}</button>
    </form>
  );
}
