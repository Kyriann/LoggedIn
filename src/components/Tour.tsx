import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, Info, X } from "lucide-react";
import { tr } from "../i18n";

// Visite guidée : une bulle à la fois, avec une flèche vers l'élément décrit
// (repéré par son attribut data-tour). Une étape sans cible présente est
// passée ; une étape sans sélecteur s'affiche au centre.

export type TourStep = {
  target?: string;
  placement?: "right" | "left" | "bottom" | "top";
  icon: ReactNode;
  title: string;
  text: string;
  /** Emplacement montré quand la cible n'est pas encore affichée, avec une mention. */
  fallback?: string;
  missingNote?: string;
};

type Props = { steps: TourStep[]; onClose: () => void; onStep?: (fallback: string | undefined) => void };

const GAP = 14;
const PAD = 6;
const WIDTH = 360;

function find(name: string): DOMRect | null {
  const el = document.querySelector(`[data-tour="${name}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width || r.height ? r : null;
}

function rectOf(step: TourStep): DOMRect | null {
  if (!step.target) return null;
  return find(step.target) ?? (step.fallback ? find(step.fallback) : null);
}

const isGhost = (step: TourStep) => !!step.target && !find(step.target);

export function Tour({ steps, onClose, onStep }: Props) {
  const shown = steps.filter((s) => !s.target || rectOf(s));
  const [index, setIndex] = useState(0);
  const step = shown[Math.min(index, shown.length - 1)];
  const [rect, setRect] = useState<DOMRect | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; arrow: number }>({ left: 0, top: 0, arrow: 0 });

  // Fait apparaître l'emplacement « à venir » de l'étape en cours, s'il y en a un.
  useEffect(() => onStep?.(step && isGhost(step) ? step.fallback : undefined), [step, onStep]);

  useLayoutEffect(() => {
    const update = () => setRect(rectOf(step));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [step]);

  useLayoutEffect(() => {
    const b = bubble.current;
    if (!b) return;
    const w = b.offsetWidth;
    const h = b.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
    if (!rect) return setPos({ left: (vw - w) / 2, top: (vh - h) / 2, arrow: 0 });
    const p = step.placement ?? "right";
    let left: number;
    let top: number;
    if (p === "right" || p === "left") {
      left = p === "right" ? rect.right + PAD + GAP : rect.left - PAD - GAP - w;
      top = clamp(rect.top + rect.height / 2 - h / 2, 10, vh - h - 10);
      setPos({ left, top, arrow: clamp(rect.top + rect.height / 2 - top, 18, h - 18) });
    } else {
      top = p === "bottom" ? rect.bottom + PAD + GAP : rect.top - PAD - GAP - h;
      left = clamp(rect.left + rect.width / 2 - w / 2, 10, vw - w - 10);
      setPos({ left, top, arrow: clamp(rect.left + rect.width / 2 - left, 18, w - 18) });
    }
  }, [rect, step]);

  // Le focus passe sur la bulle : les touches ne partent pas dans un terminal ouvert.
  useEffect(() => bubble.current?.focus(), []);

  if (!step) return null;
  const last = index >= shown.length - 1;
  const next = () => (last ? onClose() : setIndex((i) => i + 1));
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowRight") next();
    else if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
  };
  const placement = rect ? step.placement ?? "right" : "center";

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label={tr("Visite guidée")}>
      {rect ? (
        <div
          className={`tour-spot${isGhost(step) ? " ghost" : ""}`}
          style={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }}
        />
      ) : (
        <div className="tour-dim" />
      )}
      <div
        ref={bubble}
        tabIndex={-1}
        onKeyDown={onKey}
        className={`tour-bubble tour-${placement}`}
        style={{ left: pos.left, top: pos.top, width: WIDTH, ["--arrow" as string]: `${pos.arrow}px` }}
      >
        <div className="tour-head">
          <span className="tour-icon">{step.icon}</span>
          <strong>{step.title}</strong>
          <button className="tour-x" title={tr("Passer la visite")} onClick={onClose}>
            <X size={14} />
          </button>
        </div>
        <p>{step.text}</p>
        {isGhost(step) && step.missingNote && (
          <div className="tour-note"><Info size={13} /> {step.missingNote}</div>
        )}
        <div className="tour-foot">
          <span className="tour-dots" aria-label={`${index + 1} / ${shown.length}`}>
            {shown.map((_, i) => (
              <i key={i} className={i === index ? "on" : i < index ? "done" : undefined} />
            ))}
          </span>
          <span className="tour-count">{index + 1} / {shown.length}</span>
          <button className="ghost" onClick={onClose}>{tr("Passer")}</button>
          {index > 0 && (
            <button className="ghost icon" title={tr("Précédent")} onClick={() => setIndex((i) => i - 1)}>
              <ArrowLeft size={14} />
            </button>
          )}
          <button className="primary" onClick={next}>
            {last ? <><Check size={14} /> {tr("Terminer")}</> : <>{tr("Suivant")} <ArrowRight size={14} /></>}
          </button>
        </div>
      </div>
    </div>
  );
}
