import { Cable, Globe, Monitor, MonitorPlay, SquareTerminal, Terminal, type LucideIcon } from "lucide-react";
import type { Protocol } from "../types";
import { tr } from "../i18n";

/** Nom court affiché pour un protocole. */
export const protocolLabel = (p: Protocol) => (p === "serial" ? tr("SÉRIE") : p.toUpperCase());

/** Icône d'un protocole (arbre replié). */
const ICONS: Record<Protocol, LucideIcon> = {
  rdp: Monitor,
  ssh: SquareTerminal,
  vnc: MonitorPlay,
  web: Globe,
  telnet: Terminal,
  serial: Cable,
};

export function ProtocolBadge({ protocol }: { protocol: Protocol }) {
  return <span className={`badge badge-${protocol}`}>{protocolLabel(protocol)}</span>;
}

/** Icône seule, aux couleurs du badge du protocole. */
export function ProtocolIcon({ protocol, size = 18 }: { protocol: Protocol; size?: number }) {
  const Icon = ICONS[protocol] ?? Monitor;
  return <Icon size={size} className={`proto-icon proto-${protocol}`} aria-hidden />;
}
