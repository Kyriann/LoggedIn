//! Terminaux Telnet et port série, affichés dans le même terminal que SSH.
//!
//! Ils réutilisent les événements et les saisies du terminal SSH
//! (`SshEvent`, `SshInput`), si bien que la saisie simultanée et les
//! snippets fonctionnent aussi.

use std::{io::Read, time::Duration};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use tauri::ipc::Channel;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::mpsc,
};

use crate::ssh::{SshEvent, SshInput};

const IAC: u8 = 255;
const DONT: u8 = 254;
const DO: u8 = 253;
const WONT: u8 = 252;
const WILL: u8 = 251;
const SB: u8 = 250;
const SE: u8 = 240;
const ECHO: u8 = 1;
const SGA: u8 = 3;
const TTYPE: u8 = 24;
const NAWS: u8 = 31;

fn data(bytes: &[u8]) -> SshEvent {
    SshEvent::Data { data: B64.encode(bytes) }
}

/// Décodeur du protocole Telnet : sépare les données des commandes et
/// prépare les réponses aux négociations.
#[derive(Default)]
pub struct TelnetParser {
    state: u8, // 0 données, 1 après IAC, 2 après verbe, 3 sous-négociation, 4 IAC dans SB
    verb: u8,
    sb: Vec<u8>,
    /// Taille de fenêtre acceptée par le serveur (NAWS).
    pub naws: bool,
}

impl TelnetParser {
    /// Renvoie (données à afficher, réponses à envoyer au serveur).
    pub fn feed(&mut self, input: &[u8], size: (u16, u16)) -> (Vec<u8>, Vec<u8>) {
        let (mut out, mut reply) = (Vec::new(), Vec::new());
        for &b in input {
            match self.state {
                0 if b == IAC => self.state = 1,
                0 => out.push(b),
                1 => match b {
                    IAC => {
                        out.push(IAC);
                        self.state = 0;
                    }
                    DO | DONT | WILL | WONT => {
                        self.verb = b;
                        self.state = 2;
                    }
                    SB => {
                        self.sb.clear();
                        self.state = 3;
                    }
                    _ => self.state = 0,
                },
                2 => {
                    self.state = 0;
                    match (self.verb, b) {
                        (DO, NAWS) => {
                            self.naws = true;
                            reply.extend([IAC, WILL, NAWS]);
                            reply.extend(naws(size));
                        }
                        (DO, TTYPE) => reply.extend([IAC, WILL, TTYPE]),
                        (DO, o) => reply.extend([IAC, WONT, o]),
                        (WILL, o @ (ECHO | SGA)) => reply.extend([IAC, DO, o]),
                        (WILL, o) => reply.extend([IAC, DONT, o]),
                        _ => {}
                    }
                }
                3 if b == IAC => self.state = 4,
                3 => {
                    if self.sb.len() < 256 {
                        self.sb.push(b)
                    }
                }
                4 if b == SE => {
                    self.state = 0;
                    // Le serveur demande le type de terminal (SB TTYPE SEND).
                    if self.sb.first() == Some(&TTYPE) && self.sb.get(1) == Some(&1) {
                        reply.extend([IAC, SB, TTYPE, 0]);
                        reply.extend(b"XTERM-256COLOR");
                        reply.extend([IAC, SE]);
                    }
                }
                _ => self.state = 3,
            }
        }
        (out, reply)
    }
}

/// Sous-négociation NAWS (colonnes, lignes), avec doublement des 0xFF.
pub fn naws((cols, rows): (u16, u16)) -> Vec<u8> {
    let mut v = vec![IAC, SB, NAWS];
    for b in [cols.to_be_bytes(), rows.to_be_bytes()].concat() {
        v.push(b);
        if b == IAC {
            v.push(IAC);
        }
    }
    v.extend([IAC, SE]);
    v
}

/// Saisie vers le serveur : 0xFF doublé, Entrée envoyée en CR LF.
pub fn encode_input(input: &[u8]) -> Vec<u8> {
    let mut v = Vec::with_capacity(input.len());
    for &b in input {
        match b {
            IAC => v.extend([IAC, IAC]),
            b'\r' => v.extend(b"\r\n"),
            _ => v.push(b),
        }
    }
    v
}

/// Ouvre une session Telnet ; renvoie l'émetteur des saisies.
pub async fn telnet(host: &str, port: u16, cols: u32, rows: u32, timeout: Duration, events: Channel<SshEvent>) -> Result<mpsc::UnboundedSender<SshInput>, String> {
    let stream = tokio::time::timeout(timeout, tokio::net::TcpStream::connect((host, port)))
        .await
        .map_err(|_| format!("{host}:{port} ne répond pas."))?
        .map_err(|e| format!("Connexion Telnet impossible : {e}"))?;
    let _ = stream.set_nodelay(true);
    let (mut rd, mut wr) = stream.into_split();
    let (tx, mut rx) = mpsc::unbounded_channel::<SshInput>();
    let _ = events.send(data("\x1b[33mTelnet n'est pas chiffré : n'y tapez pas de mot de passe sensible sur un réseau non maîtrisé.\x1b[0m\r\n".as_bytes()));
    tokio::spawn(async move {
        let mut parser = TelnetParser::default();
        let mut size = (cols as u16, rows as u16);
        let mut buf = vec![0u8; 16 * 1024];
        let reason = loop {
            tokio::select! {
                n = rd.read(&mut buf) => match n {
                    Ok(0) => break None,
                    Ok(n) => {
                        let (out, reply) = parser.feed(&buf[..n], size);
                        if !out.is_empty() {
                            let _ = events.send(data(&out));
                        }
                        if !reply.is_empty() && wr.write_all(&reply).await.is_err() {
                            break Some("Connexion interrompue.".to_string());
                        }
                    }
                    Err(e) => break Some(e.to_string()),
                },
                msg = rx.recv() => match msg {
                    Some(SshInput::Data(d)) => {
                        if wr.write_all(&encode_input(&d)).await.is_err() {
                            break Some("Connexion interrompue.".to_string());
                        }
                    }
                    Some(SshInput::Resize(c, r)) => {
                        size = (c as u16, r as u16);
                        if parser.naws {
                            let _ = wr.write_all(&naws(size)).await;
                        }
                    }
                    Some(SshInput::Close) | None => break None,
                },
            }
        };
        let _ = events.send(SshEvent::Closed { reason });
    });
    Ok(tx)
}

/// Ports série présents sur la machine.
pub fn serial_ports() -> Vec<String> {
    serialport::available_ports()
        .map(|v| v.into_iter().map(|p| p.port_name).collect())
        .unwrap_or_default()
}

/// Ouvre un port série (8 bits, sans parité, 1 bit d'arrêt).
pub fn serial(port: &str, baud: u32, events: Channel<SshEvent>) -> Result<mpsc::UnboundedSender<SshInput>, String> {
    let mut reader = serialport::new(port, baud)
        .timeout(Duration::from_millis(100))
        .open()
        .map_err(|e| format!("Impossible d'ouvrir {port} : {e}"))?;
    let mut writer = reader.try_clone().map_err(|e| e.to_string())?;
    let (tx, mut rx) = mpsc::unbounded_channel::<SshInput>();
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop_reader = stop.clone();
    let ev = events.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let reason = loop {
            if stop_reader.load(std::sync::atomic::Ordering::Relaxed) {
                break None;
            }
            match reader.read(&mut buf) {
                Ok(0) => {}
                Ok(n) => {
                    let _ = ev.send(data(&buf[..n]));
                }
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(e) => break Some(format!("Port série : {e}")),
            }
        };
        let _ = ev.send(SshEvent::Closed { reason });
    });
    std::thread::spawn(move || {
        use std::io::Write;
        while let Some(msg) = rx.blocking_recv() {
            match msg {
                SshInput::Data(d) => {
                    if writer.write_all(&d).is_err() {
                        break;
                    }
                }
                SshInput::Resize(..) => {}
                SshInput::Close => break,
            }
        }
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
    });
    Ok(tx)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn telnet_negotiation() {
        let mut p = TelnetParser::default();
        let (out, reply) = p.feed(&[b'h', IAC, DO, NAWS, IAC, WILL, ECHO, IAC, DO, 39, b'i', IAC, IAC], (80, 24));
        assert_eq!(out, vec![b'h', b'i', IAC]);
        let mut want = vec![IAC, WILL, NAWS, IAC, SB, NAWS, 0, 80, 0, 24, IAC, SE];
        want.extend([IAC, DO, ECHO, IAC, WONT, 39]);
        assert_eq!(reply, want);
        assert!(p.naws);
        // Demande du type de terminal.
        let (_, reply) = p.feed(&[IAC, SB, TTYPE, 1, IAC, SE], (80, 24));
        assert!(reply.windows(14).any(|w| w == b"XTERM-256COLOR"));
        // Paquet coupé au milieu d'une commande.
        let (o1, r1) = p.feed(&[b'a', IAC], (80, 24));
        let (o2, r2) = p.feed(&[WILL, SGA, b'b'], (80, 24));
        assert_eq!((o1, o2), (vec![b'a'], vec![b'b']));
        assert!(r1.is_empty());
        assert_eq!(r2, vec![IAC, DO, SGA]);
    }

    #[test]
    fn input_encoding() {
        assert_eq!(encode_input(b"ls\r"), b"ls\r\n".to_vec());
        assert_eq!(encode_input(&[IAC]), vec![IAC, IAC]);
        assert_eq!(naws((255, 24)), vec![IAC, SB, NAWS, 0, 255, 255, 0, 24, IAC, SE]);
    }

    /// Serveur Telnet minimal : négocie l'écho puis renvoie ce qu'il reçoit.
    #[tokio::test]
    async fn telnet_roundtrip() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            s.write_all(&[IAC, WILL, ECHO, b'>', b' ']).await.unwrap();
            let mut buf = [0u8; 64];
            let mut got = Vec::new();
            while !got.ends_with(b"\r\n") {
                let n = s.read(&mut buf).await.unwrap();
                got.extend_from_slice(&buf[..n]);
            }
            let line: Vec<u8> = got.iter().copied().filter(|b| ![IAC, DO, ECHO].contains(b)).collect();
            s.write_all(&line).await.unwrap();
        });
        let out = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
        let sink = out.clone();
        let ch = Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(j) = body {
                let v: serde_json::Value = serde_json::from_str(&j).unwrap();
                if let Some(d) = v["data"].as_str() {
                    sink.lock().unwrap().extend(B64.decode(d).unwrap());
                }
            }
            Ok(())
        });
        let tx = telnet("127.0.0.1", port, 80, 24, Duration::from_secs(2), ch).await.unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        tx.send(SshInput::Data(b"bonjour\r".to_vec())).unwrap();
        for _ in 0..30 {
            tokio::time::sleep(Duration::from_millis(50)).await;
            if String::from_utf8_lossy(&out.lock().unwrap()).contains("bonjour") {
                break;
            }
        }
        let text = String::from_utf8_lossy(&out.lock().unwrap()).to_string();
        assert!(text.contains("> ") && text.contains("bonjour\r\n"), "{text:?}");
    }

    /// Port série virtuel (socat) : `cargo test -- --ignored serial_live`
    #[test]
    #[ignore]
    fn serial_live() {
        let mut socat = std::process::Command::new("socat")
            .args(["pty,raw,echo=0,link=/tmp/lgi-a", "pty,raw,echo=0,link=/tmp/lgi-b"])
            .spawn()
            .unwrap();
        std::thread::sleep(Duration::from_millis(500));
        let out = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
        let sink = out.clone();
        let ch = Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(j) = body {
                let v: serde_json::Value = serde_json::from_str(&j).unwrap();
                if let Some(d) = v["data"].as_str() {
                    sink.lock().unwrap().extend(B64.decode(d).unwrap());
                }
            }
            Ok(())
        });
        let tx = serial("/tmp/lgi-a", 115_200, ch).unwrap();
        let mut other = serialport::new("/tmp/lgi-b", 115_200).timeout(Duration::from_secs(2)).open().unwrap();
        tx.send(SshInput::Data(b"AT\r".to_vec())).unwrap();
        let mut buf = [0u8; 3];
        other.read_exact(&mut buf).unwrap();
        use std::io::Write;
        other.write_all(b"OK\r\n").unwrap();
        std::thread::sleep(Duration::from_millis(400));
        tx.send(SshInput::Close).unwrap();
        let _ = socat.kill();
        let _ = socat.wait();
        assert_eq!(&buf, b"AT\r");
        assert_eq!(&*out.lock().unwrap(), b"OK\r\n");
    }
}
