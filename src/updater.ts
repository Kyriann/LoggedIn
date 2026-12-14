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
    return { version: "0.8.0", portable: await isPortable(), install: async () => {} };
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
