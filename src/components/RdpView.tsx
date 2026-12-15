import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { api, errorMessage, type RdpInputOp, type RdpLink } from "../api";
import type { SessionStatus } from "./Terminal";
import { canvasPng, setCapturer } from "../capture";

/** Scancodes (jeu 1) des touches physiques, indépendants de la disposition du clavier. */
const SCANCODES: Record<string, number> = {
  Escape: 0x01, Digit1: 0x02, Digit2: 0x03, Digit3: 0x04, Digit4: 0x05, Digit5: 0x06, Digit6: 0x07, Digit7: 0x08, Digit8: 0x09, Digit9: 0x0a, Digit0: 0x0b,
  Minus: 0x0c, Equal: 0x0d, Backspace: 0x0e, Tab: 0x0f,
  KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16, KeyI: 0x17, KeyO: 0x18, KeyP: 0x19,
  BracketLeft: 0x1a, BracketRight: 0x1b, Enter: 0x1c, ControlLeft: 0x1d,
  KeyA: 0x1e, KeyS: 0x1f, KeyD: 0x20, KeyF: 0x21, KeyG: 0x22, KeyH: 0x23, KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26,
  Semicolon: 0x27, Quote: 0x28, Backquote: 0x29, ShiftLeft: 0x2a, Backslash: 0x2b,
  KeyZ: 0x2c, KeyX: 0x2d, KeyC: 0x2e, KeyV: 0x2f, KeyB: 0x30, KeyN: 0x31, KeyM: 0x32,
  Comma: 0x33, Period: 0x34, Slash: 0x35, ShiftRight: 0x36, NumpadMultiply: 0x37, AltLeft: 0x38, Space: 0x39, CapsLock: 0x3a,
  F1: 0x3b, F2: 0x3c, F3: 0x3d, F4: 0x3e, F5: 0x3f, F6: 0x40, F7: 0x41, F8: 0x42, F9: 0x43, F10: 0x44,
  NumLock: 0x45, ScrollLock: 0x46, Numpad7: 0x47, Numpad8: 0x48, Numpad9: 0x49, NumpadSubtract: 0x4a,
  Numpad4: 0x4b, Numpad5: 0x4c, Numpad6: 0x4d, NumpadAdd: 0x4e, Numpad1: 0x4f, Numpad2: 0x50, Numpad3: 0x51, Numpad0: 0x52,
  NumpadDecimal: 0x53, IntlBackslash: 0x56, F11: 0x57, F12: 0x58,
  NumpadEnter: 0xe01c, ControlRight: 0xe01d, NumpadDivide: 0xe035, PrintScreen: 0xe037, AltRight: 0xe038,
  Home: 0xe047, ArrowUp: 0xe048, PageUp: 0xe049, ArrowLeft: 0xe04b, ArrowRight: 0xe04d, End: 0xe04f,
  ArrowDown: 0xe050, PageDown: 0xe051, Insert: 0xe052, Delete: 0xe053, MetaLeft: 0xe05b, MetaRight: 0xe05c, ContextMenu: 0xe05d,
};

/**
 * Dessine une image reçue du cœur : `[largeur, hauteur, nombre]` puis, pour chaque
 * zone modifiée, `[x, y, w, h]` (u16 little-endian) et ses pixels RGBA.
 */
export function drawFrame(cv: HTMLCanvasElement, ctx: CanvasRenderingContext2D, buf: ArrayBuffer) {
  const v = new DataView(buf);
  const fw = v.getUint16(0, true);
  const fh = v.getUint16(2, true);
  const count = v.getUint16(4, true);
  if (cv.width !== fw || cv.height !== fh) {
    cv.width = fw;
    cv.height = fh;
  }
  let at = 6;
  for (let i = 0; i < count && at + 8 <= buf.byteLength; i++) {
    const x = v.getUint16(at, true);
    const y = v.getUint16(at + 2, true);
    const w = v.getUint16(at + 4, true);
    const h = v.getUint16(at + 6, true);
    at += 8;
    const len = w * h * 4;
    if (w === 0 || h === 0 || at + len > buf.byteLength) break;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(buf, at, len), w, h), x, y);
    at += len;
  }
}

interface Props {
  connectionId: string;
  active: boolean;
  /** Partage du presse-papiers texte avec le serveur. */
  clipboard: boolean;
  /** Son du serveur sur ce PC, lecteurs et imprimante partagés. */
  redirect: { audio: boolean; drives: boolean; printers: boolean; wallpaper: boolean };
  onStatus: (s: SessionStatus, msg?: string) => void;
  /** Reçoit une fonction pour envoyer Ctrl+Alt+Suppr. */
  onReady?: (send: { ctrlAltDel: () => void } | undefined) => void;
}

/** Bureau à distance affiché dans l'onglet (client RDP intégré, côté Rust). */
export function RdpView({ connectionId, active, clipboard, redirect, onStatus, onReady }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef(onStatus);
  const readyRef = useRef(onReady);
  /** Donne le clavier à la session ; remplacé une fois la connexion lancée. */
  const grabRef = useRef<() => void>(() => canvas.current?.focus());
  /** Ajuste la résolution à la taille de l'onglet ; remplacé une fois la connexion lancée. */
  const fitRef = useRef<() => void>(() => {});
  /**
   * Serveur sans redimensionnement dynamique : la session est rouverte à la taille de
   * l'onglet. `reconnectedFor` évite de recommencer pour une taille déjà demandée.
   */
  const [generation, setGeneration] = useState(0);
  const reconnectedFor = useRef("");
  useEffect(() => {
    statusRef.current = onStatus;
    readyRef.current = onReady;
  });

  useEffect(() => {
    const cv = canvas.current!;
    // desynchronized : le navigateur affiche le canevas sans attendre la composition de
    // la page (une image de moins de retard, comme un client natif).
    const ctx = cv.getContext("2d", { alpha: false, desynchronized: true })!;
    let session: string | undefined;
    let link: RdpLink | undefined;
    let disposed = false;
    // Envoi immédiat par la liaison locale (pas d'attente de l'image suivante) ;
    // repli sur l'IPC tant qu'elle n'est pas ouverte.
    const send = (ops: RdpInputOp[]) => {
      if (!session) return;
      if (!link?.send(ops)) api.rdpInput(session, ops).catch(() => {});
    };

    // Sous Windows, le clavier d'une session passe par une fenêtre native : tant que la page
    // a le focus, Windows ne laisse pas LoggedIn retirer la touche Windows au PC.
    const native = isTauri() && navigator.userAgent.includes("Windows");
    const grab = () => {
      if (!native) return void cv.focus();
      if (session) api.rdpCaptureKeyboard(session).catch(() => {});
    };
    grabRef.current = grab;

    /** Taille de l'onglet en pixels, ou undefined s'il n'est pas (encore) affiché. */
    const boxSize = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r || r.width < 50 || r.height < 50) return undefined;
      return { w: Math.round(r.width), h: Math.round(r.height) };
    };
    let connected = false;
    // L'onglet n'a plus la taille du bureau distant : on demande la sienne au serveur. Le cœur
    // garde la demande tant que le serveur n'est pas prêt à redimensionner (juste après la
    // connexion), donc une fenêtre agrandie ou passée en plein écran pendant la connexion est
    // aussi prise en compte.
    const fit = () => {
      const size = boxSize();
      if (!session || !connected || !size) return;
      if (Math.abs(size.w - cv.width) > 2 || Math.abs(size.h - cv.height) > 2) api.rdpResize(session, size.w, size.h).catch(() => {});
    };
    fitRef.current = fit;

    statusRef.current("connecting");
    // Démarrage différé : un montage annulé aussitôt (mode strict de React) n'ouvre pas
    // de seconde session, qui prendrait la place de la première sur le serveur. On attend
    // aussi que la page soit mise en page (au démarrage de l'appli, l'onglet peut encore
    // être à zéro ou à sa taille d'avant l'agrandissement de la fenêtre).
    const timer = setTimeout(async () => {
      for (let i = 0; i < 30 && !boxSize() && !disposed; i++) await new Promise((r) => requestAnimationFrame(r));
      if (disposed) return;
      const start = boxSize() ?? { w: 1280, h: 720 };
      api
      .rdpOpen(
        connectionId,
        start.w,
        start.h,
        clipboard,
        redirect,
        (buf) => drawFrame(cv, ctx, buf),
        (e) => {
          if (disposed) return;
          if (e.type === "resizeUnsupported") {
            // Le serveur ne suit pas : on rouvre la session à la taille de l'onglet, une seule
            // fois par taille (un serveur qui impose la sienne ne provoque pas de boucle).
            const size = boxSize();
            const key = size ? `${size.w}x${size.h}` : "";
            if (size && key !== reconnectedFor.current && (Math.abs(size.w - cv.width) > 2 || Math.abs(size.h - cv.height) > 2)) {
              reconnectedFor.current = key;
              setGeneration((g) => g + 1);
            }
            return;
          }
          if (e.type === "connected") {
            connected = true;
            cv.width = e.width;
            cv.height = e.height;
            ctx.fillStyle = "#0a0c10";
            ctx.fillRect(0, 0, e.width, e.height);
            statusRef.current("connected");
            setCapturer(connectionId, () => canvasPng(cv));
            readyRef.current?.({
              ctrlAltDel: () => {
                const keys = [0x1d, 0x38, 0xe053];
                send([...keys.map((code) => ({ t: "key" as const, code, down: true })), ...keys.reverse().map((code) => ({ t: "key" as const, code, down: false }))]);
              },
            });
            grab();
            // Taille de l'onglet changée pendant la connexion, ou ouverte avant la mise en page.
            requestAnimationFrame(fit);
          } else {
            cv.style.cursor = "";
            setCapturer(connectionId, undefined);
            readyRef.current?.(undefined);
            statusRef.current(e.reason ? "error" : "closed", e.reason ?? undefined);
          }
        },
        // Forme du pointeur distant (flèches de redimensionnement, curseur texte…).
        (cursor) => {
          if (!disposed && cv.style.cursor !== cursor) cv.style.cursor = cursor;
        },
      )
      .then((l) => {
        if (disposed) {
          l.close();
          return void api.rdpClose(l.id);
        }
        link = l;
        const id = (session = l.id);
        if (native) grab();
        else if (document.activeElement === cv) api.rdpFocus(id, true).catch(() => {});
        fit();
      })
      .catch((err) => statusRef.current("error", errorMessage(err)));
    }, 0);

    // L'onglet change de taille (fenêtre déplacée ou redimensionnée, arbre ou panneau
    // masqué) : on demande au serveur la nouvelle résolution, une fois le geste terminé.
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(fit, 400);
    });
    observer.observe(box.current!);

    const pos = (e: MouseEvent) => {
      const r = cv.getBoundingClientRect();
      // Le canevas garde ses proportions (object-fit: contain).
      const scale = Math.min(r.width / cv.width, r.height / cv.height);
      const ox = (r.width - cv.width * scale) / 2;
      const oy = (r.height - cv.height * scale) / 2;
      const x = Math.round((e.clientX - r.left - ox) / scale);
      const y = Math.round((e.clientY - r.top - oy) / scale);
      return { x: Math.max(0, Math.min(cv.width - 1, x)), y: Math.max(0, Math.min(cv.height - 1, y)) };
    };
    // Mouvements : « pointerrawupdate » arrive dès que la souris bouge, sans attendre
    // l'image suivante comme « mousemove ». Au plus un envoi toutes les 4 ms.
    const raw = "onpointerrawupdate" in cv;
    const moveEvent = raw ? "pointerrawupdate" : "mousemove";
    let lastMove = 0;
    let moveTimer: ReturnType<typeof setTimeout> | undefined;
    let pendingMove: { x: number; y: number } | undefined;
    const flushMove = () => {
      moveTimer = undefined;
      if (!pendingMove) return;
      lastMove = performance.now();
      send([{ t: "move", ...pendingMove }]);
      pendingMove = undefined;
    };
    const move = (e: Event) => {
      pendingMove = pos(e as MouseEvent);
      const wait = 4 - (performance.now() - lastMove);
      if (wait <= 0) flushMove();
      else moveTimer ??= setTimeout(flushMove, wait);
    };
    // Ctrl, Maj et Alt tels qu'au moment du clic : la session les reprend avant le clic
    // (Ctrl+clic, Maj+clic), même si le clavier était ailleurs juste avant.
    const mods = (e: MouseEvent): RdpInputOp => ({ t: "mods", ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey });
    // Hors Windows natif : Verr. Num (pavé numérique), Verr. Maj et Arrêt défil suivent ce PC.
    let locks = "";
    const syncLocks = (e: MouseEvent | KeyboardEvent): RdpInputOp[] => {
      if (native) return [];
      const l = { num: e.getModifierState("NumLock"), caps: e.getModifierState("CapsLock"), scroll: e.getModifierState("ScrollLock") };
      const k = `${l.num}${l.caps}${l.scroll}`;
      if (k === locks) return [];
      locks = k;
      return [{ t: "locks", ...l }];
    };
    const down = (e: MouseEvent) => {
      pendingMove = undefined;
      grab();
      e.preventDefault();
      send([...syncLocks(e), mods(e), { t: "move", ...pos(e) }, { t: "button", button: e.button, down: true }]);
    };
    const up = (e: MouseEvent) => {
      pendingMove = undefined;
      e.preventDefault();
      send([mods(e), { t: "move", ...pos(e) }, { t: "button", button: e.button, down: false }]);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const vertical = Math.abs(e.deltaY) >= Math.abs(e.deltaX);
      const d = vertical ? -e.deltaY : e.deltaX;
      const units = Math.max(-255, Math.min(255, Math.round(d * (e.deltaMode === 1 ? 40 : 1.2))));
      if (units) send([mods(e), { t: "wheel", vertical, delta: units }]);
    };
    const key = (down: boolean) => (e: KeyboardEvent) => {
      const code = SCANCODES[e.code];
      e.preventDefault();
      e.stopPropagation();
      // Touche Windows : empêche le menu Démarrer du PC de s'ouvrir au relâchement.
      if (down && !e.repeat && (e.code === "MetaLeft" || e.code === "MetaRight")) api.rdpWinMask().catch(() => {});
      // Verrous lus avant la touche (sauf si c'est le verrou lui-même, que le serveur bascule).
      const pre = ["NumLock", "CapsLock", "ScrollLock"].includes(e.code) ? [] : syncLocks(e);
      if (e.code === "Pause") {
        if (down && !e.repeat) send([{ t: "pause" }]);
      } else if (code !== undefined) send([...pre, { t: "key", code, down }]);
      else if (e.key.length === 1) send([...pre, { t: "unicode", ch: e.key, down }]);
    };
    const keydown = key(true);
    const keyup = key(false);
    // Tant que la session a le focus, la touche Windows lui est réservée (pas au PC).
    const focus = () => !native && session && api.rdpFocus(session, true).catch(() => {});
    const blur = () => {
      if (native) return;
      send([{ t: "releaseAll" }]);
      if (session) api.rdpFocus(session, false).catch(() => {});
    };
    const menu = (e: Event) => e.preventDefault();

    cv.addEventListener(moveEvent, move);
    cv.addEventListener("mousedown", down);
    cv.addEventListener("mouseup", up);
    cv.addEventListener("wheel", wheel, { passive: false });
    cv.addEventListener("keydown", keydown);
    cv.addEventListener("keyup", keyup);
    cv.addEventListener("focus", focus);
    cv.addEventListener("blur", blur);
    cv.addEventListener("contextmenu", menu);
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(resizeTimer);
      observer.disconnect();
      setCapturer(connectionId, undefined);
      readyRef.current?.(undefined);
      if (session) {
        if (document.activeElement === cv) api.rdpFocus(session, false).catch(() => {});
        api.rdpClose(session);
      }
      link?.close();
      cv.removeEventListener(moveEvent, move);
      clearTimeout(moveTimer);
      cv.removeEventListener("mousedown", down);
      cv.removeEventListener("mouseup", up);
      cv.removeEventListener("wheel", wheel);
      cv.removeEventListener("keydown", keydown);
      cv.removeEventListener("keyup", keyup);
      cv.removeEventListener("focus", focus);
      cv.removeEventListener("blur", blur);
      cv.removeEventListener("contextmenu", menu);
    };
  }, [connectionId, generation]);

  useEffect(() => {
    // Retour sur l'onglet : la session reprend le clavier (fenêtre native sous Windows).
    // La taille a pu changer pendant que l'onglet était caché (plein écran, fenêtre agrandie).
    if (active)
      requestAnimationFrame(() => {
        grabRef.current();
        fitRef.current();
      });
  }, [active]);

  return (
    <div className="rdp" ref={box}>
      <canvas ref={canvas} tabIndex={0} />
    </div>
  );
}
