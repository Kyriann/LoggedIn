import { invoke, isTauri } from "@tauri-apps/api/core";
import type { IBufferCell, Terminal as XTerm } from "@xterm/xterm";

/**
 * Capture d'écran d'une session ouverte, faite uniquement à la demande (bouton).
 * L'image reste sur ce PC : enregistrée dans Images/LoggedIn et copiée dans le
 * presse-papiers. Rien n'est envoyé ailleurs ni écrit dans le journal.
 */
export type Capturer = () => Promise<Blob | null>;

const capturers = new Map<string, Capturer>();
const listeners = new Set<() => void>();

/** Enregistre (ou retire) la fonction de capture de la session d'une connexion. */
export function setCapturer(connectionId: string, fn: Capturer | undefined) {
  if (fn) capturers.set(connectionId, fn);
  else capturers.delete(connectionId);
  listeners.forEach((l) => l());
}

export function hasCapturer(connectionId: string | undefined): boolean {
  return !!connectionId && capturers.has(connectionId);
}

export function onCapturersChange(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Image PNG d'un canevas (RDP, VNC). */
export function canvasPng(cv: HTMLCanvasElement | null | undefined): Promise<Blob | null> {
  if (!cv || !cv.width || !cv.height) return Promise.resolve(null);
  return new Promise((resolve) => cv.toBlob((b) => resolve(b), "image/png"));
}

/** Nom de fichier : nom de la connexion + date et heure locales, sans caractère interdit. */
export function captureName(connectionName: string, d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  const safe = connectionName.replace(/[^\p{L}\p{N} ._-]/gu, "_").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 60) || "capture";
  return `${safe} ${stamp}`;
}

/** Résultat : chemin du fichier enregistré et copie réussie ou non. */
export interface CaptureResult {
  path: string;
  copied: boolean;
}

/** Capture la session, l'enregistre en PNG dans Images/LoggedIn et la copie dans le presse-papiers. */
export async function captureSession(connectionId: string, connectionName: string): Promise<CaptureResult | null> {
  const blob = await capturers.get(connectionId)?.();
  if (!blob) return null;
  const name = captureName(connectionName);
  let copied = false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    copied = true;
  } catch {
    // Presse-papiers indisponible (fenêtre sans focus, système) : le fichier suffit.
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!isTauri()) return { path: `Images/LoggedIn/${name}.png`, copied };
  const path = await invoke<string>("screenshot_save", bytes, { headers: { "x-capture-name": encodeURIComponent(name) } });
  return { path, copied };
}

/* ---- Terminal : rendu de l'écran visible d'xterm dans une image ---- */

export interface TermTheme {
  background: string;
  foreground: string;
  /** 16 couleurs de base (0 à 15). */
  ansi: string[];
}

/** Couleur d'un index de la palette 256 couleurs. */
export function paletteColor(i: number, ansi: string[]): string {
  if (i < 16) return ansi[i] ?? ansi[i % 8];
  if (i < 232) {
    const n = i - 16;
    const level = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return `rgb(${level(Math.floor(n / 36))},${level(Math.floor(n / 6) % 6)},${level(n % 6)})`;
  }
  const g = 8 + (i - 232) * 10;
  return `rgb(${g},${g},${g})`;
}

/** Dessine les lignes visibles du terminal (couleurs, gras, inversion) sur un canevas. */
export function terminalPng(t: XTerm, theme: TermTheme): Promise<Blob | null> {
  const buf = t.buffer.active;
  const fontSize = t.options.fontSize ?? 14;
  const font = t.options.fontFamily ?? "monospace";
  const cv = document.createElement("canvas");
  const ctx = cv.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.font = `${fontSize}px ${font}`;
  const cw = Math.ceil(ctx.measureText("W").width) || Math.ceil(fontSize * 0.6);
  const ch = Math.ceil(fontSize * 1.2);
  const pad = 8;
  // Résolution de l'écran (texte net sur un écran à 125 %, 150 %…).
  const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
  cv.width = Math.round((t.cols * cw + pad * 2) * dpr);
  cv.height = Math.round((t.rows * ch + pad * 2) * dpr);
  ctx.scale(dpr, dpr);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.textBaseline = "top";
  const color = (mode: "fg" | "bg", cell: IBufferCell): string | undefined => {
    const fg = mode === "fg";
    if (fg ? cell.isFgDefault() : cell.isBgDefault()) return undefined;
    const v = fg ? cell.getFgColor() : cell.getBgColor();
    if (fg ? cell.isFgRGB() : cell.isBgRGB()) return `rgb(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255})`;
    return paletteColor(v, theme.ansi);
  };
  for (let row = 0; row < t.rows; row++) {
    const line = buf.getLine(buf.viewportY + row);
    if (!line) continue;
    for (let col = 0; col < t.cols; col++) {
      const cell = line.getCell(col);
      if (!cell || cell.getWidth() === 0) continue;
      const x = pad + col * cw;
      const y = pad + row * ch;
      let fg = color("fg", cell) ?? theme.foreground;
      let bg = color("bg", cell);
      if (cell.isInverse()) [fg, bg] = [bg ?? theme.background, fg];
      if (bg) {
        ctx.fillStyle = bg;
        ctx.fillRect(x, y, cw * cell.getWidth(), ch);
      }
      const chars = cell.getChars();
      if (!chars || chars === " " || cell.isInvisible()) continue;
      ctx.font = `${cell.isItalic() ? "italic " : ""}${cell.isBold() ? "bold " : ""}${fontSize}px ${font}`;
      ctx.globalAlpha = cell.isDim() ? 0.6 : 1;
      ctx.fillStyle = fg;
      ctx.fillText(chars, x, y + (ch - fontSize) / 2);
      if (cell.isUnderline()) ctx.fillRect(x, y + ch - 2, cw * cell.getWidth(), 1);
    }
  }
  ctx.globalAlpha = 1;
  return canvasPng(cv);
}
