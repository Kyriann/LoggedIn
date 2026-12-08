import type { Protocol } from "../types";
import { tr } from "../i18n";

/** Nom court affiché pour un protocole. */
export const protocolLabel = (p: Protocol) => (p === "serial" ? tr("SÉRIE") : p.toUpperCase());

export function ProtocolBadge({ protocol }: { protocol: Protocol }) {
  return <span className={`badge badge-${protocol}`}>{protocolLabel(protocol)}</span>;
}
