import { useEffect, useRef } from "react";
import RFB from "@novnc/novnc";
import { api, errorMessage } from "../api";
import type { SessionStatus } from "./Terminal";

/** Visionneuse VNC intégrée (noVNC), reliée au serveur par le pont Rust. */
export function VncView({ connectionId, onStatus }: { connectionId: string; onStatus: (s: SessionStatus, msg?: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const statusRef = useRef(onStatus);
  useEffect(() => {
    statusRef.current = onStatus;
  });

  useEffect(() => {
    let rfb: RFB | undefined;
    let disposed = false;
    statusRef.current("connecting");
    api
      .vncOpen(connectionId)
      .then(({ url }) => {
        if (disposed) return;
        rfb = new RFB(host.current!, url, { shared: true });
        rfb.scaleViewport = true;
        rfb.background = "#0a0c10";
        rfb.addEventListener("connect", () => statusRef.current("connected"));
        rfb.addEventListener("disconnect", (e) => {
          const clean = (e as CustomEvent<{ clean: boolean }>).detail?.clean;
          statusRef.current(clean ? "closed" : "error", clean ? undefined : "La connexion VNC a été interrompue.");
        });
        rfb.addEventListener("credentialsrequired", () => {
          statusRef.current("error", "Le serveur VNC demande un mot de passe : ajoutez-le dans la fiche de la connexion.");
          rfb?.disconnect();
        });
        rfb.addEventListener("securityfailure", () => statusRef.current("error", "Mot de passe VNC refusé par le serveur."));
      })
      .catch((err) => statusRef.current("error", errorMessage(err)));
    return () => {
      disposed = true;
      rfb?.disconnect();
    };
  }, [connectionId]);

  return <div className="vnc" ref={host} />;
}
