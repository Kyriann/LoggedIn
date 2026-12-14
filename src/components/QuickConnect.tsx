import { useEffect, useMemo, useRef, useState } from "react";
import type { Connection } from "../types";
import { ProtocolBadge } from "./ProtocolBadge";
import { tr } from "../i18n";
import { useBackdropClose } from "../backdrop";

interface Props {
  connections: Connection[];
  onPick: (c: Connection) => void;
  onClose: () => void;
}

export function QuickConnect({ connections, onPick, onClose }: Props) {
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  // Une simple recherche : seul le clic qui réactive la fenêtre est ignoré.
  const backdrop = useBackdropClose(onClose);
  useEffect(() => input.current?.focus(), []);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    return connections.filter((c) => !s || `${c.protocol} ${c.name} ${c.host}`.toLowerCase().includes(s)).slice(0, 8);
  }, [q, connections]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    if (e.key === "ArrowDown") setIndex((i) => Math.min(i + 1, results.length - 1));
    if (e.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
    if (e.key === "Enter" && results[index]) onPick(results[index]);
  };

  return (
    <div className="overlay" {...backdrop.overlay}>
      <div className="palette">
        <input
          ref={input}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setIndex(0);
          }}
          onKeyDown={onKey}
          placeholder={tr("Nom, hôte ou protocole… (ex. ssh web)")}
        />
        <ul>
          {results.map((c, i) => (
            <li key={c.id} className={i === index ? "active" : ""} onMouseEnter={() => setIndex(i)} onClick={() => onPick(c)}>
              <ProtocolBadge protocol={c.protocol} />
              <span>{c.name}</span>
              <span className="muted right">{c.host}</span>
            </li>
          ))}
          {results.length === 0 && <li className="muted">{tr("Aucun résultat")}</li>}
        </ul>
      </div>
    </div>
  );
}
