import { useRef, useState } from "react";
import { tr } from "../i18n";
import { clampPanel, panelMax, type PanelSpec } from "../panelWidth";

interface Props {
  panel: PanelSpec;
  /** Bord du panneau qui porte la poignée : droit pour l'arbre, gauche pour la fiche. */
  edge: "left" | "right";
  width: number;
  onResize: (width: number) => void;
  label: string;
}

/**
 * Poignée sur le bord d'un panneau latéral : glisser pour élargir ou rétrécir,
 * double-clic pour revenir à la largeur par défaut, flèches au clavier.
 */
export function PanelResizer({ panel, edge, width, onResize, label }: Props) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const [active, setActive] = useState(false);
  // Poignée à gauche : tirer vers la gauche élargit le panneau.
  const dir = edge === "right" ? 1 : -1;
  const set = (w: number) => onResize(clampPanel(panel, w));

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: width };
    setActive(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    set(start.current.w + dir * (e.clientX - start.current.x));
  };
  const stop = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    start.current = null;
    setActive(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 50 : 10;
    if (e.key === "ArrowLeft") set(width - dir * step);
    else if (e.key === "ArrowRight") set(width + dir * step);
    else if (e.key === "Home") set(panel.min);
    else if (e.key === "End") set(panelMax(panel));
    else if (e.key === "Enter") set(panel.def);
    else return;
    e.preventDefault();
  };

  return (
    <div
      className={`panel-resizer ${edge}${active ? " active" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={panel.min}
      aria-valuemax={panelMax(panel)}
      aria-valuenow={width}
      tabIndex={0}
      title={tr("Glisser pour redimensionner, double-clic pour la largeur par défaut")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={() => set(panel.def)}
      onKeyDown={onKeyDown}
    />
  );
}
