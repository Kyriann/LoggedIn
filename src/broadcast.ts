import { useSyncExternalStore } from "react";
import { api } from "./api";

/**
 * Saisie simultanée : quand elle est active, ce qui est tapé dans un terminal
 * SSH part vers tous les terminaux ouverts, sauf ceux qu'on a exclus.
 * Rien n'est mémorisé : elle repart désactivée à chaque lancement.
 */
let enabled = false;
const sessions = new Set<string>();
const excluded = new Set<string>();
const listeners = new Set<() => void>();
let snapshot = { enabled, targets: 0 };

function emit() {
  snapshot = { enabled, targets: [...sessions].filter((s) => !excluded.has(s)).length };
  listeners.forEach((l) => l());
}

export const broadcast = {
  register(id: string) {
    sessions.add(id);
    emit();
  },
  unregister(id: string) {
    sessions.delete(id);
    excluded.delete(id);
    emit();
  },
  setEnabled(on: boolean) {
    enabled = on;
    if (!on) excluded.clear();
    emit();
  },
  isExcluded: (id: string) => excluded.has(id),
  toggleExcluded(id: string) {
    if (excluded.has(id)) excluded.delete(id);
    else excluded.add(id);
    emit();
  },
  /** Envoie une saisie depuis une session, à toutes les sessions concernées. */
  send(from: string, data: string) {
    if (!enabled || excluded.has(from)) return void api.sshWrite(from, data);
    for (const id of sessions) if (!excluded.has(id)) api.sshWrite(id, data);
  },
};

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** État de la saisie simultanée, relu à chaque changement. */
export function useBroadcast() {
  return useSyncExternalStore(subscribe, () => snapshot);
}
