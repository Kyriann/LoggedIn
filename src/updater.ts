import { isTauri } from "@tauri-apps/api/core";

export interface UpdateInfo {
  version: string;
  notes?: string;
  /** Télécharge, vérifie la signature, installe puis redémarre l'application. */
  install: (onProgress: (pct: number | null) => void) => Promise<void>;
}

/** Cherche une nouvelle version publiée (Releases GitHub). Renvoie null si l'application est à jour. */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!isTauri()) {
    // Aperçu navigateur : simule une mise à jour avec ?update.
    if (!new URLSearchParams(location.search).has("update")) return null;
    return { version: "0.6.0", install: async () => {} };
  }
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;
  return {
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
