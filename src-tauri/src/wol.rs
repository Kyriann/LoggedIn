//! Wake-on-LAN : « paquet magique » UDP (6 × 0xFF puis 16 fois l'adresse MAC).

use std::net::{Ipv4Addr, UdpSocket};

/// Normalise une adresse MAC (AA:BB:CC:DD:EE:FF, AA-BB-…, AABB.CCDD.EEFF ou
/// aabbccddeeff) en `AA:BB:CC:DD:EE:FF`. Vide : aucune adresse.
pub fn normalize_mac(s: &str) -> Result<Option<String>, String> {
    let s = s.trim();
    if s.is_empty() {
        return Ok(None);
    }
    let hex: String = s.chars().filter(|c| !":-. ".contains(*c)).collect();
    if hex.len() != 12 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!("Adresse MAC invalide : « {s} ». Exemple : 00:1A:2B:3C:4D:5E"));
    }
    let up = hex.to_ascii_uppercase();
    Ok(Some((0..6).map(|i| &up[i * 2..i * 2 + 2]).collect::<Vec<_>>().join(":")))
}

fn mac_bytes(mac: &str) -> Result<[u8; 6], String> {
    let norm = normalize_mac(mac)?.ok_or("Aucune adresse MAC.")?;
    let mut out = [0u8; 6];
    for (i, part) in norm.split(':').enumerate() {
        out[i] = u8::from_str_radix(part, 16).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

pub fn magic_packet(mac: &str) -> Result<Vec<u8>, String> {
    let m = mac_bytes(mac)?;
    let mut p = vec![0xFF; 6];
    for _ in 0..16 {
        p.extend_from_slice(&m);
    }
    Ok(p)
}

/// Envoie le paquet en diffusion générale, en diffusion sur le /24 de l'hôte
/// (si c'est une adresse IPv4) et vers l'hôte lui-même, ports 9 et 7.
pub fn wake(mac: &str, host: &str) -> Result<(), String> {
    let packet = magic_packet(mac)?;
    let sock = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|e| e.to_string())?;
    sock.set_broadcast(true).map_err(|e| e.to_string())?;
    let mut targets = vec![Ipv4Addr::BROADCAST];
    if let Ok(ip) = host.parse::<Ipv4Addr>() {
        let o = ip.octets();
        targets.push(Ipv4Addr::new(o[0], o[1], o[2], 255));
        targets.push(ip);
    }
    let mut sent = false;
    for t in targets {
        for port in [9u16, 7] {
            sent |= sock.send_to(&packet, (t, port)).is_ok();
        }
    }
    if sent { Ok(()) } else { Err("Impossible d'envoyer le paquet Wake-on-LAN sur le réseau.".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macs() {
        for s in ["00:1a:2b:3c:4d:5e", "00-1A-2B-3C-4D-5E", "001a.2b3c.4d5e", "001A2B3C4D5E"] {
            assert_eq!(normalize_mac(s).unwrap().as_deref(), Some("00:1A:2B:3C:4D:5E"));
        }
        assert_eq!(normalize_mac("  ").unwrap(), None);
        assert!(normalize_mac("00:1A:2B:3C:4D").is_err());
        assert!(normalize_mac("GG:1A:2B:3C:4D:5E").is_err());
        let p = magic_packet("00:1A:2B:3C:4D:5E").unwrap();
        assert_eq!(p.len(), 102);
        assert_eq!(&p[..6], &[0xFF; 6]);
        assert_eq!(&p[96..], &[0x00, 0x1A, 0x2B, 0x3C, 0x4D, 0x5E]);
    }

    #[test]
    fn packet_reaches_host() {
        let rx = UdpSocket::bind("127.0.0.1:0").unwrap();
        let port = rx.local_addr().unwrap().port();
        let tx = UdpSocket::bind("127.0.0.1:0").unwrap();
        tx.send_to(&magic_packet("001A2B3C4D5E").unwrap(), ("127.0.0.1", port)).unwrap();
        let mut buf = [0u8; 200];
        let (n, _) = rx.recv_from(&mut buf).unwrap();
        assert_eq!(n, 102);
    }
}
