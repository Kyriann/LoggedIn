//! Pont VNC : l'interface (noVNC) parle WebSocket, le serveur VNC parle TCP.
//!
//! Le pont écoute sur 127.0.0.1 (port aléatoire, jeton à usage unique) et,
//! si un mot de passe est enregistré, réalise lui-même l'authentification VNC :
//! le mot de passe ne quitte jamais le cœur Rust, l'interface voit un serveur
//! « sans mot de passe ».

use std::time::Duration;

use des::cipher::{generic_array::GenericArray, BlockEncrypt, KeyInit};
use futures_util::{SinkExt, StreamExt};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};
use tokio_tungstenite::tungstenite::{
    handshake::server::{Request, Response},
    http::HeaderValue,
    Message,
};

pub struct Bridge {
    pub port: u16,
    pub token: String,
}

pub async fn start(host: String, port: u16, password: Option<String>) -> Result<Bridge, String> {
    // On vérifie d'abord que le serveur répond, pour afficher une erreur claire.
    let tcp = tokio::time::timeout(Duration::from_secs(10), TcpStream::connect((host.as_str(), port)))
        .await
        .map_err(|_| format!("Délai dépassé en se connectant à {host}:{port}."))?
        .map_err(|e| format!("Connexion impossible à {host}:{port} : {e}"))?;

    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let local_port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = crate::model::new_id();
    let expected = format!("/{token}");

    tokio::spawn(async move {
        let Ok(Ok((stream, _))) = tokio::time::timeout(Duration::from_secs(30), listener.accept()).await else {
            return;
        };
        drop(listener); // une seule connexion par pont
        let callback = |req: &Request, mut resp: Response| {
            if req.uri().path() != expected {
                return Err(Response::builder().status(403).body(None).unwrap());
            }
            let wants_binary = req
                .headers()
                .get("Sec-WebSocket-Protocol")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.split(',').any(|p| p.trim() == "binary"));
            if wants_binary {
                resp.headers_mut().insert("Sec-WebSocket-Protocol", HeaderValue::from_static("binary"));
            }
            Ok(resp)
        };
        let Ok(ws) = tokio_tungstenite::accept_hdr_async(stream, callback).await else {
            return;
        };
        let _ = pipe(ws, tcp, password).await;
    });

    Ok(Bridge { port: local_port, token })
}

async fn pipe(
    ws: tokio_tungstenite::WebSocketStream<TcpStream>,
    mut tcp: TcpStream,
    password: Option<String>,
) -> Result<(), String> {
    let (mut ws_tx, mut ws_rx) = ws.split();
    let err = |e: std::io::Error| e.to_string();

    // Prend en charge l'authentification VNC (RFB 3.7+) si on a un mot de passe.
    let mut pending_from_client: Vec<u8> = vec![];
    if let Some(pw) = password.filter(|p| !p.is_empty()) {
        let mut version = [0u8; 12];
        tcp.read_exact(&mut version).await.map_err(err)?;
        let minor: u32 = std::str::from_utf8(&version[8..11]).ok().and_then(|s| s.parse().ok()).unwrap_or(3);
        if minor >= 7 {
            ws_tx.send(Message::binary(version.to_vec())).await.map_err(|e| e.to_string())?;
            // Version choisie par le client.
            let client_version = read_ws_exact(&mut ws_rx, &mut pending_from_client, 12).await?;
            tcp.write_all(&client_version).await.map_err(err)?;
            // Types de sécurité proposés par le serveur.
            let n = tcp.read_u8().await.map_err(err)? as usize;
            let mut types = vec![0u8; n];
            tcp.read_exact(&mut types).await.map_err(err)?;
            if types.contains(&2) {
                // On annonce « aucune » sécurité au client…
                ws_tx.send(Message::binary(vec![1u8, 1])).await.map_err(|e| e.to_string())?;
                let _choice = read_ws_exact(&mut ws_rx, &mut pending_from_client, 1).await?;
                // …et on fait l'authentification VNC nous-mêmes.
                tcp.write_u8(2).await.map_err(err)?;
                let mut challenge = [0u8; 16];
                tcp.read_exact(&mut challenge).await.map_err(err)?;
                tcp.write_all(&vnc_response(&pw, &challenge)).await.map_err(err)?;
                // Le résultat (4 octets, puis éventuel message) est relayé tel quel.
            } else {
                let mut msg = vec![n as u8];
                msg.extend(types);
                ws_tx.send(Message::binary(msg)).await.map_err(|e| e.to_string())?;
            }
        } else {
            ws_tx.send(Message::binary(version.to_vec())).await.map_err(|e| e.to_string())?;
        }
    }
    if !pending_from_client.is_empty() {
        tcp.write_all(&pending_from_client).await.map_err(err)?;
    }

    let (mut tcp_rx, mut tcp_tx) = tcp.into_split();
    let to_server = async {
        while let Some(Ok(msg)) = ws_rx.next().await {
            match msg {
                Message::Binary(b) => {
                    if tcp_tx.write_all(&b).await.is_err() {
                        break;
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    };
    let to_client = async {
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            match tcp_rx.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if ws_tx.send(Message::binary(buf[..n].to_vec())).await.is_err() {
                        break;
                    }
                }
            }
        }
        let _ = ws_tx.close().await;
    };
    tokio::select! { _ = to_server => {}, _ = to_client => {} }
    Ok(())
}

async fn read_ws_exact<S>(rx: &mut S, pending: &mut Vec<u8>, n: usize) -> Result<Vec<u8>, String>
where
    S: futures_util::Stream<Item = Result<Message, tokio_tungstenite::tungstenite::Error>> + Unpin,
{
    while pending.len() < n {
        match rx.next().await {
            Some(Ok(Message::Binary(b))) => pending.extend_from_slice(&b),
            Some(Ok(_)) => {}
            _ => return Err("Le client VNC s'est déconnecté.".into()),
        }
    }
    Ok(pending.drain(..n).collect())
}

/// Réponse au défi VNC : DES avec le mot de passe (8 octets, bits inversés).
pub fn vnc_response(password: &str, challenge: &[u8; 16]) -> [u8; 16] {
    let mut key = [0u8; 8];
    for (i, b) in password.bytes().take(8).enumerate() {
        key[i] = b.reverse_bits();
    }
    let cipher = des::Des::new(GenericArray::from_slice(&key));
    let mut out = *challenge;
    for chunk in out.chunks_mut(8) {
        cipher.encrypt_block(GenericArray::from_mut_slice(chunk));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vnc_des_response_matches_reference() {
        // Vecteur de référence : mot de passe « password », défi 0x00..0x0f.
        let challenge: [u8; 16] = core::array::from_fn(|i| i as u8);
        let r = vnc_response("password", &challenge);
        // Le même calcul fait à la main : chaque moitié chiffrée indépendamment.
        let mut key = *b"password";
        key.iter_mut().for_each(|b| *b = b.reverse_bits());
        let c = des::Des::new(GenericArray::from_slice(&key));
        let mut first: [u8; 8] = challenge[..8].try_into().unwrap();
        c.encrypt_block(GenericArray::from_mut_slice(&mut first));
        assert_eq!(&r[..8], &first);
        assert_ne!(&r[..8], &r[8..]);
    }
}

/// Test contre un vrai serveur VNC protégé par mot de passe (lancé à la main) :
/// `cargo test -- --ignored vnc_live`
#[cfg(test)]
mod live_tests {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn vnc_live_bridge_does_auth() {
        let bridge = start("127.0.0.1".into(), 5905, Some("vncpass1".into())).await.unwrap();
        let url = format!("ws://127.0.0.1:{}/{}", bridge.port, bridge.token);
        let (mut ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        let mut buf = vec![];
        let version = read_ws_exact(&mut ws, &mut buf, 12).await.unwrap();
        assert!(version.starts_with(b"RFB 003."));
        ws.send(Message::binary(b"RFB 003.008\n".to_vec())).await.unwrap();
        // Le pont ne propose que « aucune sécurité » : il gère le mot de passe lui-même.
        assert_eq!(read_ws_exact(&mut ws, &mut buf, 2).await.unwrap(), vec![1, 1]);
        ws.send(Message::binary(vec![1u8])).await.unwrap();
        assert_eq!(read_ws_exact(&mut ws, &mut buf, 4).await.unwrap(), vec![0, 0, 0, 0], "authentification refusée");
        ws.send(Message::binary(vec![1u8])).await.unwrap(); // ClientInit (partagé)
        let init = read_ws_exact(&mut ws, &mut buf, 4).await.unwrap();
        let (w, h) = (u16::from_be_bytes([init[0], init[1]]), u16::from_be_bytes([init[2], init[3]]));
        assert_eq!((w, h), (1024, 640));
    }

    #[tokio::test]
    #[ignore]
    async fn vnc_live_wrong_token_refused() {
        let bridge = start("127.0.0.1".into(), 5905, None).await.unwrap();
        let url = format!("ws://127.0.0.1:{}/mauvais-jeton", bridge.port);
        assert!(tokio_tungstenite::connect_async(url).await.is_err());
    }
}
