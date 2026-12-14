import { useEffect, useRef } from "react";
import RFB from "@novnc/novnc";
import { api, errorMessage } from "../api";
import type { Settings } from "../types";
import type { SessionStatus } from "./Terminal";
import { tr } from "../i18n";
import { canvasPng, setCapturer } from "../capture";

/** Visionneuse VNC intégrée (noVNC), reliée au serveur par le pont Rust. */
export function VncView({ connectionId, settings, onStatus }: { connectionId: string; settings: Settings; onStatus: (s: SessionStatus, msg?: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const statusRef = useRef(onStatus);
  const rfbRef = useRef<RFB>(null);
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
        rfb = new RFB(host.current!, url, { shared: settings.vncShared });
        rfbRef.current = rfb;
        apply(rfb, settings);
        rfb.background = "#0a0c10";
        rfb.addEventListener("connect", () => {
          statusRef.current("connected");
          // Image du bureau distant telle que reçue (canevas de noVNC).
          setCapturer(connectionId, () => canvasPng(host.current?.querySelector("canvas")));
        });
        rfb.addEventListener("disconnect", (e) => {
          setCapturer(connectionId, undefined);
          const clean = (e as CustomEvent<{ clean: boolean }>).detail?.clean;
          statusRef.current(clean ? "closed" : "error", clean ? undefined : tr("La connexion VNC a été interrompue."));
        });
        rfb.addEventListener("credentialsrequired", () => {
          statusRef.current("error", tr("Le serveur VNC demande un mot de passe : ajoutez-le dans la fiche de la connexion."));
          rfb?.disconnect();
        });
        rfb.addEventListener("securityfailure", () => statusRef.current("error", tr("Mot de passe VNC refusé par le serveur.")));
      })
      .catch((err) => statusRef.current("error", errorMessage(err)));
    return () => {
      disposed = true;
      setCapturer(connectionId, undefined);
      rfb?.disconnect();
    };
  }, [connectionId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (rfbRef.current) apply(rfbRef.current, settings);
  }, [settings]);

  return <div className="vnc" ref={host} />;
}

function apply(rfb: RFB, s: Settings) {
  rfb.scaleViewport = s.vncScale;
  rfb.clipViewport = !s.vncScale;
  rfb.viewOnly = s.vncViewOnly;
  rfb.qualityLevel = s.vncQuality;
  rfb.compressionLevel = s.vncCompression;
}
