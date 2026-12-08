import type { Protocol } from "../types";

export function ProtocolBadge({ protocol }: { protocol: Protocol }) {
  return <span className={`badge badge-${protocol}`}>{protocol.toUpperCase()}</span>;
}
