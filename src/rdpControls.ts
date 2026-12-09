import { useEffect, useState } from "react";

/** Actions d'une session RDP ouverte, affichées dans le panneau d'informations. */
export interface RdpControls {
  ctrlAltDel: () => void;
  openExternal: () => Promise<void>;
}

const controls = new Map<string, RdpControls>();
const listeners = new Set<() => void>();

/** Enregistre (ou retire) les actions de la session RDP d'une connexion. */
export function setRdpControls(connectionId: string, value: RdpControls | undefined) {
  if (value) controls.set(connectionId, value);
  else controls.delete(connectionId);
  listeners.forEach((l) => l());
}

/** Actions de la session RDP connectée pour cette connexion, s'il y en a une. */
export function useRdpControls(connectionId: string): RdpControls | undefined {
  const [, refresh] = useState(0);
  useEffect(() => {
    const l = () => refresh((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return controls.get(connectionId);
}
