//! Découverte de machines : scan TCP d'une plage d'adresses et lecture de
//! l'annuaire Active Directory.
//!
//! Le scan se limite à une simple ouverture de connexion TCP sur quelques
//! ports d'administration (aucune donnée envoyée) et à 1024 adresses au plus.

use std::{net::Ipv4Addr, time::Duration};

use futures_util::{stream, StreamExt};
use serde::{Deserialize, Serialize};

/// Nombre maximal d'adresses par scan (un /22).
pub const MAX_HOSTS: u32 = 1024;
/// Ports qu'on accepte de sonder : SSH, RDP, VNC, Telnet, HTTPS (consoles web).
pub const ALLOWED_PORTS: [u16; 5] = [22, 3389, 5900, 23, 443];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub host: String,
    pub name: Option<String>,
    pub ports: Vec<u16>,
    pub os: Option<String>,
    pub description: Option<String>,
}

/// Lit une plage : `10.0.0.0/24`, `10.0.0.10-10.0.0.50`, `10.0.0.10-50` ou une adresse seule.
pub fn parse_range(s: &str) -> Result<Vec<Ipv4Addr>, String> {
    let s = s.trim();
    let bad = || format!("Plage invalide : « {s} ». Exemples : 192.168.1.0/24, 192.168.1.10-192.168.1.50.");
    let (start, end) = if let Some((ip, prefix)) = s.split_once('/') {
        let ip: Ipv4Addr = ip.trim().parse().map_err(|_| bad())?;
        let prefix: u32 = prefix.trim().parse().map_err(|_| bad())?;
        if prefix > 32 {
            return Err(bad());
        }
        if prefix < 22 {
            return Err(format!("Plage trop grande : {MAX_HOSTS} adresses au plus (/22)."));
        }
        let mask = if prefix == 0 { 0 } else { u32::MAX << (32 - prefix) };
        let net = u32::from(ip) & mask;
        let last = net | !mask;
        // Adresses de réseau et de diffusion exclues, sauf pour /31 et /32.
        if prefix <= 30 { (net + 1, last - 1) } else { (net, last) }
    } else if let Some((a, b)) = s.split_once('-') {
        let a: Ipv4Addr = a.trim().parse().map_err(|_| bad())?;
        let b = b.trim();
        let b: Ipv4Addr = match b.parse::<u8>() {
            Ok(last) => {
                let o = a.octets();
                Ipv4Addr::new(o[0], o[1], o[2], last)
            }
            Err(_) => b.parse().map_err(|_| bad())?,
        };
        (u32::from(a), u32::from(b))
    } else {
        let ip: Ipv4Addr = s.parse().map_err(|_| bad())?;
        (u32::from(ip), u32::from(ip))
    };
    if end < start {
        return Err(bad());
    }
    if end - start >= MAX_HOSTS {
        return Err(format!("Plage trop grande : {MAX_HOSTS} adresses au plus."));
    }
    Ok((start..=end).map(Ipv4Addr::from).collect())
}

/// Sonde les ports demandés sur chaque adresse, 128 connexions à la fois.
pub async fn scan(hosts: Vec<Ipv4Addr>, ports: Vec<u16>, timeout: Duration) -> Vec<Found> {
    let ports: Vec<u16> = ports.into_iter().filter(|p| ALLOWED_PORTS.contains(p)).collect();
    probe(hosts, ports, timeout).await
}

async fn probe(hosts: Vec<Ipv4Addr>, ports: Vec<u16>, timeout: Duration) -> Vec<Found> {
    let probes: Vec<(Ipv4Addr, u16)> = hosts.iter().flat_map(|&h| ports.iter().map(move |&p| (h, p))).collect();
    let results: Vec<Option<(Ipv4Addr, u16)>> = stream::iter(probes)
        .map(|(h, p)| tokio::spawn(async move {
            let ok = matches!(
                tokio::time::timeout(timeout, tokio::net::TcpStream::connect((h, p))).await,
                Ok(Ok(_))
            );
            ok.then_some((h, p))
        }))
        .buffer_unordered(128)
        .map(|r| r.ok().flatten())
        .collect()
        .await;
    let open: Vec<(Ipv4Addr, u16)> = results.into_iter().flatten().collect();
    let mut found: Vec<Found> = Vec::new();
    let mut sorted = open;
    sorted.sort();
    for (h, p) in sorted {
        let host = h.to_string();
        match found.last_mut() {
            Some(f) if f.host == host => f.ports.push(p),
            _ => found.push(Found { host, name: None, ports: vec![p], os: None, description: None }),
        }
    }
    found
}

#[derive(Deserialize)]
#[cfg_attr(not(windows), allow(dead_code))]
struct AdRow {
    name: Option<String>,
    dns: Option<String>,
    os: Option<String>,
    description: Option<String>,
}

/// Transforme la sortie JSON de PowerShell (objet seul ou tableau).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse_ad_json(json: &str) -> Result<Vec<Found>, String> {
    let json = json.trim().trim_start_matches('\u{feff}');
    if json.is_empty() {
        return Ok(Vec::new());
    }
    let rows: Vec<AdRow> = if json.starts_with('[') {
        serde_json::from_str(json).map_err(|e| e.to_string())?
    } else {
        vec![serde_json::from_str(json).map_err(|e| e.to_string())?]
    };
    let clean = |s: Option<String>| s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let mut out: Vec<Found> = rows
        .into_iter()
        .filter_map(|r| {
            let name = clean(r.name);
            let host = clean(r.dns).or_else(|| name.clone())?;
            // Un nom d'hôte ne contient ni espace ni caractère de contrôle.
            if host.chars().any(|c| c.is_whitespace() || c.is_control()) {
                return None;
            }
            let os = clean(r.os);
            let windows = os.as_deref().is_some_and(|o| o.to_lowercase().contains("windows"));
            Some(Found { host, name, ports: vec![if windows { 3389 } else { 22 }], os, description: clean(r.description) })
        })
        .collect();
    out.sort_by_key(|f| f.host.to_lowercase());
    Ok(out)
}

/// Vérifie un DN de base (OU=Serveurs,DC=corp,DC=local) : caractères simples uniquement.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn check_base_dn(base: &str) -> Result<(), String> {
    let ok = base.chars().all(|c| c.is_alphanumeric() || " =,-_.".contains(c));
    if ok && base.len() <= 300 {
        Ok(())
    } else {
        Err("Base de recherche invalide. Exemple : OU=Serveurs,DC=corp,DC=local".into())
    }
}

/// Ordinateurs actifs de l'annuaire, lus avec le compte Windows de la session
/// (Kerberos) : aucun mot de passe n'est demandé ni stocké.
#[cfg(windows)]
pub fn ad_computers(base: Option<&str>) -> Result<Vec<Found>, String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine};
    use std::os::windows::process::CommandExt;

    const SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$s = New-Object System.DirectoryServices.DirectorySearcher
if ($env:LOGGEDIN_AD_BASE) { $s.SearchRoot = New-Object System.DirectoryServices.DirectoryEntry('LDAP://' + $env:LOGGEDIN_AD_BASE) }
$s.Filter = '(&(objectCategory=computer)(!(userAccountControl:1.2.840.113556.1.4.803:=2)))'
$s.PageSize = 1000
$s.SizeLimit = 5000
foreach ($p in 'name', 'dnshostname', 'operatingsystem', 'description') { [void]$s.PropertiesToLoad.Add($p) }
@($s.FindAll() | ForEach-Object { [pscustomobject]@{ name = [string]$_.Properties['name'][0]; dns = [string]$_.Properties['dnshostname'][0]; os = [string]$_.Properties['operatingsystem'][0]; description = [string]$_.Properties['description'][0] } }) | ConvertTo-Json -Compress"#;

    let base = base.map(str::trim).filter(|b| !b.is_empty());
    if let Some(b) = base {
        check_base_dn(b)?;
    }
    let encoded = B64.encode(SCRIPT.encode_utf16().flat_map(|u| u.to_le_bytes()).collect::<Vec<u8>>());
    // Chemin complet : pas de powershell.exe pris au hasard dans le PATH.
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let exe = format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe");
    let out = std::process::Command::new(exe)
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", &encoded])
        .env("LOGGEDIN_AD_BASE", base.unwrap_or(""))
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output()
        .map_err(|e| format!("PowerShell introuvable : {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let first = err.lines().find(|l| !l.trim().is_empty()).unwrap_or("erreur inconnue");
        return Err(format!("Annuaire inaccessible (ce PC est-il dans le domaine ?) : {first}"));
    }
    parse_ad_json(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(not(windows))]
pub fn ad_computers(_base: Option<&str>) -> Result<Vec<Found>, String> {
    Err("L'import Active Directory n'est disponible que sous Windows.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("10.0.0.0/30").unwrap(), vec![Ipv4Addr::new(10, 0, 0, 1), Ipv4Addr::new(10, 0, 0, 2)]);
        assert_eq!(parse_range("192.168.1.0/24").unwrap().len(), 254);
        assert_eq!(parse_range("10.0.0.10-12").unwrap().len(), 3);
        assert_eq!(parse_range("10.0.0.250-10.0.1.5").unwrap().len(), 12);
        assert_eq!(parse_range(" 10.0.0.7 ").unwrap(), vec![Ipv4Addr::new(10, 0, 0, 7)]);
        assert!(parse_range("10.0.0.0/16").is_err());
        assert!(parse_range("10.0.0.0-10.0.8.0").is_err());
        assert!(parse_range("10.0.0.9-3").is_err());
        assert!(parse_range("serveur; rm -rf /").is_err());
    }

    #[test]
    fn ad_json() {
        let one = r#"{"name":"SRV-AD01","dns":"srv-ad01.corp.local","os":"Windows Server 2022 Standard","description":"DC"}"#;
        let f = parse_ad_json(one).unwrap();
        assert_eq!(f[0].host, "srv-ad01.corp.local");
        assert_eq!(f[0].ports, vec![3389]);
        let many = r#"[{"name":"web01","dns":"","os":"Ubuntu","description":""},{"name":"bad host","dns":null,"os":null,"description":null}]"#;
        let f = parse_ad_json(many).unwrap();
        assert_eq!(f.len(), 1);
        assert_eq!(f[0].host, "web01");
        assert_eq!(f[0].ports, vec![22]);
        assert_eq!(f[0].description, None);
        assert!(parse_ad_json("").unwrap().is_empty());
        assert!(check_base_dn("OU=Serveurs,DC=corp,DC=local").is_ok());
        assert!(check_base_dn("DC=x)(objectClass=*").is_err());
    }

    #[tokio::test]
    async fn scan_finds_open_port() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        // Port non autorisé : ignoré.
        let f = scan(vec![Ipv4Addr::LOCALHOST], vec![port], Duration::from_millis(300)).await;
        assert!(f.is_empty());
        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let hosts = vec![Ipv4Addr::LOCALHOST, Ipv4Addr::new(127, 0, 0, 2)];
        let f = probe(hosts, vec![port, closed], Duration::from_millis(300)).await;
        assert_eq!(f, vec![Found { host: "127.0.0.1".into(), name: None, ports: vec![port], os: None, description: None }]);
    }
}
