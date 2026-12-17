/**
 * Onglets : un onglet vise une connexion. Le premier onglet d'une connexion porte
 * son identifiant ; une session supplémentaire vers la même machine (terminal)
 * reçoit « identifiant#2 », « identifiant#3 »… pour vivre à côté de la première.
 */
const SEP = "#";

/** Connexion visée par un onglet. */
export function connIdOf(tabId: string): string {
  const i = tabId.indexOf(SEP);
  return i < 0 ? tabId : tabId.slice(0, i);
}

/** Numéro de la session (1 pour l'onglet d'origine). */
export function tabNumber(tabId: string): number {
  const i = tabId.indexOf(SEP);
  return i < 0 ? 1 : Number(tabId.slice(i + 1)) || 1;
}

/** Identifiant d'un nouvel onglet vers la connexion : le premier numéro libre. */
export function newTabId(connectionId: string, tabIds: string[]): string {
  if (!tabIds.includes(connectionId)) return connectionId;
  for (let n = 2; ; n++) {
    const id = `${connectionId}${SEP}${n}`;
    if (!tabIds.includes(id)) return id;
  }
}

/** Nom affiché de l'onglet : « web-01 », puis « web-01 (2) » pour une 2e session. */
export function tabLabel(name: string, tabId: string): string {
  const n = tabNumber(tabId);
  return n > 1 ? `${name} (${n})` : name;
}

/** Protocoles qui acceptent plusieurs sessions en même temps vers la même machine. */
export function allowsSeveralSessions(protocol: string): boolean {
  return protocol === "ssh" || protocol === "telnet";
}
