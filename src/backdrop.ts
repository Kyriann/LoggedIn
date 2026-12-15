import { useRef } from "react";

// Instant où la fenêtre de LoggedIn a repris le focus (retour depuis une autre application).
let focusedAt = 0;
if (typeof window !== "undefined") window.addEventListener("focus", () => (focusedAt = Date.now()));

/** Délai pendant lequel un clic est considéré comme le clic qui réactive la fenêtre. */
const ACTIVATION_MS = 400;

/**
 * Fermeture par un clic sur le fond (palette de connexion rapide seulement ; les fenêtres de
 * dialogue ne se ferment plus au clic sur le fond, voir Modal.tsx) :
 * - le clic qui ramène LoggedIn au premier plan (retour depuis une autre application) ne ferme rien ;
 * - il faut appuyer ET relâcher sur le fond (une sélection de texte qui déborde ne ferme rien) ;
 * - dès que l'utilisateur a saisi quelque chose, le fond ne ferme plus : bouton Fermer, Annuler ou Échap.
 */
export function useBackdropClose(onClose: () => void) {
  const dirty = useRef(false);
  const pressed = useRef(false);
  const allowed = () => !dirty.current && document.hasFocus() && Date.now() - focusedAt > ACTIVATION_MS;
  return {
    overlay: {
      onMouseDown: (e: React.MouseEvent) => {
        pressed.current = e.target === e.currentTarget && e.button === 0 && allowed();
      },
      onClick: (e: React.MouseEvent) => {
        const ok = pressed.current && e.target === e.currentTarget && allowed();
        pressed.current = false;
        if (ok) onClose();
      },
    },
    content: {
      onInput: () => (dirty.current = true),
      onChange: () => (dirty.current = true),
    },
  };
}
