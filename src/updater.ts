import { invoke, isTauri } from "@tauri-apps/api/core";

export interface UpdateInfo {
  version: string;
  notes?: string;
  /** Version portable : pas d'installation automatique, on ouvre la page de téléchargement. */
  portable: boolean;
  /** Télécharge, vérifie la signature, installe puis redémarre l'application. */
  install: (onProgress: (pct: number | null) => void) => Promise<void>;
}

let portable: Promise<boolean> | undefined;

/** Version portable (données dans le dossier LoggedIn-data à côté de l'exécutable). */
export function isPortable(): Promise<boolean> {
  if (!isTauri()) return Promise.resolve(new URLSearchParams(location.search).has("portable"));
  portable ??= invoke<{ portable: boolean }>("app_info").then((i) => i.portable, () => false);
  return portable;
}

/** Cherche une nouvelle version publiée (Releases GitHub). Renvoie null si l'application est à jour. */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!isTauri()) {
    // Aperçu navigateur : simule une mise à jour avec ?update.
    if (!new URLSearchParams(location.search).has("update")) return null;
    return {
      version: "0.8.0",
      notes: "- Exemple de nouveauté.\n- Exemple de correction.\n- Example of a new feature.\n- Example of a fix.",
      portable: await isPortable(),
      install: async () => {},
    };
  }
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;
  if (await isPortable()) {
    // L'installeur ne met pas à jour un dossier portable : l'utilisateur télécharge
    // le nouveau zip et remplace l'exécutable (le dossier LoggedIn-data est conservé).
    return { version: update.version, notes: update.body, portable: true, install: () => invoke("open_releases_page") };
  }
  return {
    portable: false,
    version: update.version,
    notes: update.body,
    install: async (onProgress) => {
      let total = 0;
      let done = 0;
      await update.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        if (e.event === "Progress") {
          done += e.data.chunkLength;
          onProgress(total ? Math.round((done / total) * 100) : null);
        }
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
  };
}

export const APP_VERSION = __APP_VERSION__;
/** Date de compilation de cette version (la compilation de la release a lieu le jour de sa publication). */
export const APP_BUILD_DATE = __APP_BUILD_DATE__;
/** Page des versions publiées (même adresse que RELEASES_URL côté Rust, src-tauri/src/portable.rs). */
export const RELEASES_URL = "https://github.com/Kyriann/LoggedIn/releases/latest";

/** Intervalles proposés pour la recherche périodique (minutes ; 0 = au démarrage seulement). */
export const UPDATE_INTERVALS: readonly number[] = [0, 30, 60, 120, 360, 1440];

/** Intervalle lu dans les réglages locaux : seules les valeurs proposées sont acceptées, sinon 1 heure. */
export function updateInterval(minutes: unknown): number {
  return typeof minutes === "number" && UPDATE_INTERVALS.includes(minutes) ? minutes : 60;
}

/** Délai sans clavier ni souris avant d'afficher la fenêtre, pour ne pas couper une frappe en cours. */
export const UPDATE_IDLE_MS = 30_000;

/**
 * Faut-il afficher la fenêtre « mise à jour disponible » ? Pas pour une version déjà
 * repoussée avec « Plus tard » pendant cette session (le bouton de la barre du bas reste),
 * ni tant qu'une autre fenêtre est ouverte ou que l'utilisateur est en train de travailler.
 */
export function shouldPromptUpdate(opts: {
  found: string;
  dismissed?: string;
  busy: boolean;
  idleMs: number;
}): boolean {
  if (opts.found === opts.dismissed) return false;
  return !opts.busy && opts.idleMs >= UPDATE_IDLE_MS;
}
