//! Client RDP intégré (IronRDP) : le bureau distant s'affiche dans l'onglet.
//!
//! Les zones modifiées de l'écran passent par un WebSocket local (127.0.0.1,
//! port aléatoire, chemin secret à usage unique) plutôt que par l'IPC de Tauri,
//! dont chaque message coûte un script et une requête sous WebView2. Un message
//! binaire : `[largeur, hauteur, nombre]` puis, pour chaque zone, `[x, y, w, h]`
//! (u16 little-endian) suivis de ses pixels RGBA. Dans l'autre sens, l'interface
//! envoie ses entrées (texte JSON) et un accusé (binaire) par image affichée :
//! au plus `MAX_IN_FLIGHT` images attendent, le retard ne s'accumule jamais.

use std::time::Duration;

use ironrdp_cliprdr::backend::CliprdrBackend;
use ironrdp_cliprdr::pdu::{
    ClipboardFormat, ClipboardFormatId, ClipboardGeneralCapabilityFlags, FileContentsRequest,
    FileContentsResponse, FormatDataRequest, FormatDataResponse, LockDataId,
};
use ironrdp_cliprdr::CliprdrClient;
use ironrdp_connector::{ClientConnector, ConnectionResult, Credentials, DesktopSize};
use ironrdp_input::{Database, MouseButton, MousePosition, Operation, Scancode, WheelRotations};
use ironrdp_pdu::geometry::{InclusiveRectangle, Rectangle as _};
use ironrdp_pdu::input::fast_path::FastPathInputEvent;
use ironrdp_graphics::pointer::DecodedPointer;
use ironrdp_session::image::DecodedImage;
use ironrdp_session::{ActiveStageBuilder, ActiveStageOutput};
use ironrdp_tokio::{FramedWrite as _, TokioFramed, split_tokio_framed};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use futures_util::{SinkExt as _, StreamExt as _};
use tokio_tungstenite::tungstenite::Message;

pub struct RdpParams {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub width: u16,
    pub height: u16,
    /// Empreinte du certificat déjà connue (confiance à la première connexion).
    pub known_fingerprint: Option<String>,
    /// Partage du presse-papiers texte avec le serveur (réglage « Partager le presse-papiers »).
    pub clipboard: bool,
    /// Son du serveur joué sur ce PC (réglage « Son : sur ce PC »).
    pub audio: bool,
    /// Lecteurs de ce PC visibles sur le serveur (désactivé par défaut).
    pub drives: bool,
    /// Imprimante par défaut de ce PC disponible sur le serveur (désactivé par défaut).
    pub printers: bool,
    /// Fond d'écran du serveur (réglage « Afficher le fond d'écran », désactivé par défaut).
    pub wallpaper: bool,
}

/// Événement d'entrée venant de l'interface.
#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum InputOp {
    Move { x: u16, y: u16 },
    Button { button: u8, down: bool },
    Wheel { vertical: bool, delta: i16 },
    Key { code: u16, down: bool },
    Unicode { ch: char, down: bool },
    /// État de Ctrl, Maj et Alt au moment d'un clic ou d'un tour de molette : la session
    /// le reprend avant le clic, pour que Ctrl+clic ou Maj+clic marchent même si le clavier
    /// était ailleurs (ou a perdu le focus) juste avant.
    Mods { ctrl: bool, shift: bool, alt: bool },
    /// Verr. Num, Verr. Maj et Arrêt défil : le serveur prend l'état de ce PC.
    Locks { num: bool, caps: bool, scroll: bool },
    /// Touche Pause (séquence spéciale E1 1D 45, sans code de touche simple).
    Pause,
    ReleaseAll,
}

pub enum Command {
    Input(Vec<InputOp>),
    /// Nouvelle taille de l'onglet : le bureau distant suit, sans reconnexion.
    Resize(u16, u16),
    Close,
}

pub enum Event {
    Connected {
        width: u16,
        height: u16,
        fingerprint: String,
    },
    /// Le serveur n'a pas suivi la nouvelle taille (pas de redimensionnement dynamique) :
    /// l'onglet peut reconnecter la session à cette taille.
    ResizeUnsupported {
        width: u16,
        height: u16,
    },
    Closed(Option<String>),
}

/// Images envoyées mais pas encore affichées par l'interface.
const MAX_IN_FLIGHT: u32 = 2;
/// Au-delà, les zones modifiées sont fusionnées en un seul rectangle.
const MAX_RECTS: usize = 24;

/// Liaison locale entre la session et son onglet (images et entrées).
pub struct FrameLink {
    listener: std::net::TcpListener,
    path: String,
}

impl FrameLink {
    /// Écoute sur 127.0.0.1, port libre ; renvoie le port et le jeton à mettre dans l'adresse.
    pub fn bind() -> Result<(Self, u16, String), String> {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| err("Liaison locale", e))?;
        listener.set_nonblocking(true).map_err(|e| err("Liaison locale", e))?;
        let port = listener.local_addr().map_err(|e| err("Liaison locale", e))?.port();
        let token = crate::model::new_id();
        Ok((Self { listener, path: format!("/{token}") }, port, token))
    }

    /// Attend l'onglet : seule une connexion qui présente le jeton est acceptée, une seule fois.
    async fn accept(self) -> Option<LinkStream> {
        let listener = tokio::net::TcpListener::from_std(self.listener).ok()?;
        loop {
            let (stream, _) = listener.accept().await.ok()?;
            let _ = stream.set_nodelay(true);
            let expected = self.path.clone();
            let callback = move |req: &tokio_tungstenite::tungstenite::handshake::server::Request,
                                 resp: tokio_tungstenite::tungstenite::handshake::server::Response| {
                if req.uri().path() == expected {
                    Ok(resp)
                } else {
                    Err(tokio_tungstenite::tungstenite::http::Response::builder()
                        .status(403)
                        .body(None)
                        .unwrap_or_default())
                }
            };
            let handshake = tokio_tungstenite::accept_hdr_async(stream, callback);
            if let Ok(Ok(ws)) = tokio::time::timeout(Duration::from_secs(3), handshake).await {
                return Some(ws);
            }
        }
    }
}

type LinkStream = tokio_tungstenite::WebSocketStream<TcpStream>;

pub trait AsyncReadWrite: AsyncRead + AsyncWrite {}
impl<T: AsyncRead + AsyncWrite> AsyncReadWrite for T {}
type Upgraded = TokioFramed<Box<dyn AsyncReadWrite + Unpin + Send + Sync>>;

fn err(context: &str, e: impl std::fmt::Display) -> String {
    format!("{context} : {e}")
}

/// Nettoie un identifiant à plusieurs préfixes, par exemple
/// `CORP\\corp.example\\adm-jdupont` : on garde le nom de compte et le
/// préfixe le plus précis (le nom DNS du domaine s'il y en a un).
fn clean_user(user: &str) -> String {
    let parts: Vec<&str> = user.trim().split('\\').filter(|p| !p.is_empty()).collect();
    match parts.as_slice() {
        [] => String::new(),
        [one] => one.to_string(),
        [prefixes @ .., account] => {
            let domain = prefixes.iter().rev().find(|p| p.contains('.')).unwrap_or(&prefixes[0]);
            format!("{domain}\\{account}")
        }
    }
}

/// Sépare `DOMAINE\utilisateur` ou `utilisateur@domaine`.
pub fn split_user(user: &str) -> (String, Option<String>) {
    let user = clean_user(user);
    if let Some((d, u)) = user.split_once('\\') {
        return (u.to_string(), Some(d.to_string()));
    }
    (user.to_string(), None)
}

/// Message lisible pour un échec de connexion, avec la cause précise de CredSSP.
fn auth_error(report: &str) -> String {
    // Le rapport commence par « [CredSSP @ chemin:ligne] » : on garde la cause.
    let detail = match report.split_once(", caused by: ") {
        Some((_, causes)) => causes.replace(", caused by: ", " : "),
        None => report.rsplit("] ").next().unwrap_or(report).to_string(),
    };
    let detail = detail.trim().trim_end_matches('.');
    let lower = report.to_lowercase();
    if lower.contains("credssp") || lower.contains("logon") {
        format!("Authentification refusée par le serveur. {detail}. Vérifiez l'utilisateur (DOMAINE\\utilisateur, utilisateur@domaine ou MicrosoftAccount\\adresse@mail) et le mot de passe du compte, pas le code PIN.")
    } else {
        err("Connexion RDP", detail)
    }
}

fn config(p: &RdpParams) -> Result<ironrdp_connector::Config, String> {
    use ironrdp_pdu::rdp::capability_sets::{MajorPlatformType, client_codecs_capabilities};
    use ironrdp_pdu::rdp::client_info::{CompressionType, PerformanceFlags, TimezoneInfo};
    let (username, domain) = split_user(&p.username);
    Ok(ironrdp_connector::Config {
        desktop_size: DesktopSize {
            width: p.width,
            height: p.height,
        },
        monitor_layout: None,
        desktop_scale_factor: 0,
        desktop_physical_size: None,
        desktop_orientation: None,
        device_scale_factor: None,
        monitor_extended_layout: None,
        relative_mouse_input: false,
        enable_tls: true,
        enable_credssp: true,
        enable_standard_rdp_security: false,
        credentials: Credentials::UsernamePassword {
            username,
            password: p.password.clone(),
        },
        domain,
        client_build: 0,
        client_name: "LoggedIn".into(),
        keyboard_type: ironrdp_pdu::gcc::KeyboardType::IBM_ENHANCED,
        keyboard_subtype: 0,
        keyboard_functional_keys_count: 12,
        // Les touches sont envoyées en scancodes physiques : le serveur doit connaître la disposition.
        keyboard_layout: keyboard_layout(),
        connection_type: ironrdp_pdu::gcc::ConnectionType::Lan,
        ime_file_name: String::new(),
        bitmap: Some(ironrdp_connector::BitmapConfig {
            lossy_compression: true,
            color_depth: 32,
            codecs: client_codecs_capabilities(&[]).map_err(|e| err("Codecs", e))?,
            drawing_orders: false,
        }),
        dig_product_id: String::new(),
        client_dir: "C:\\Windows\\System32\\mstscax.dll".into(),
        alternate_shell: String::new(),
        work_dir: String::new(),
        remote_application_mode: false,
        rail_support_level: ironrdp_pdu::rdp::capability_sets::RailSupportLevel::empty(),
        platform: MajorPlatformType::WINDOWS,
        hardware_id: None,
        request_data: None,
        // Ouvre la session directement avec les identifiants du coffre.
        autologon: true,
        #[allow(deprecated)] // champ encore obligatoire, remplacé par audio_playback_mode
        enable_audio_playback: p.audio,
        audio_playback_mode: Some(if p.audio {
            ironrdp_connector::AudioPlaybackMode::Client
        } else {
            ironrdp_connector::AudioPlaybackMode::Disabled
        }),
        enable_audio_capture: false,
        // Une seule sortie audio (celle par défaut du PC), comme avant.
        redirect_multiple_audio_devices: false,
        // Comme mRemoteNG : sans fond d'écran (sauf réglage) ni animations, moins d'images
        // à transmettre (une sélection, un déplacement de fenêtre restent fluides).
        performance_flags: (if p.wallpaper { PerformanceFlags::empty() } else { PerformanceFlags::DISABLE_WALLPAPER })
            | PerformanceFlags::DISABLE_FULLWINDOWDRAG
            | PerformanceFlags::DISABLE_MENUANIMATIONS
            | PerformanceFlags::DISABLE_CURSOR_SHADOW
            | PerformanceFlags::ENABLE_FONT_SMOOTHING,
        license_cache: None,
        // Fuseau horaire : seules les règles de timezone_info sont envoyées, comme avant.
        dynamic_time_zone: None,
        timezone_info: TimezoneInfo::default(),
        compression_type: Some(CompressionType::K64),
        // Le serveur envoie la forme du pointeur (flèches, curseur texte…) : elle est
        // appliquée au canevas comme curseur de la page, sans redessiner l'image.
        enable_server_pointer: true,
        pointer_software_rendering: false,
        multitransport_flags: None,
        support_dyn_vc_gfx_protocol: false,
        // Version annoncée jusqu'ici par IronRDP (comportement inchangé).
        rdp_version: ironrdp_pdu::gcc::RdpVersion::V5_PLUS,
    })
}

/// Disposition du clavier de ce PC (identifiant de langue Windows), français par défaut.
fn keyboard_layout() -> u32 {
    #[cfg(windows)]
    {
        // SAFETY: simple lecture de la disposition du fil courant.
        let hkl = unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetKeyboardLayout(0) };
        let lang = (hkl as usize & 0xFFFF) as u32;
        if lang != 0 {
            return lang;
        }
    }
    0x040C
}

/// Kerberos n'est pas pris en charge : NTLM suffit pour CredSSP.
/// Client réseau pour Kerberos : parle directement au contrôleur de domaine (KDC).
struct KdcClient;
impl ironrdp_tokio::NetworkClient for KdcClient {
    async fn send(
        &mut self,
        req: &ironrdp_connector::sspi::generator::NetworkRequest,
    ) -> ironrdp_connector::ConnectorResult<Vec<u8>> {
        use ironrdp_connector::sspi::network_client::NetworkProtocol;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let fail = |what: &str, e: &dyn std::fmt::Display| {
            ironrdp_connector::general_err!("KDC").with_source(std::io::Error::other(format!("{what} : {e}")))
        };
        let host = req.url.host_str().unwrap_or_default().to_string();
        let addr = (host.as_str(), req.url.port().unwrap_or(88));
        let limit = Duration::from_secs(10);
        match req.protocol {
            NetworkProtocol::Tcp => {
                let mut s = tokio::time::timeout(limit, TcpStream::connect(addr))
                    .await
                    .map_err(|e| fail(&host, &e))?
                    .map_err(|e| fail(&host, &e))?;
                s.write_all(&req.data).await.map_err(|e| fail(&host, &e))?;
                let len = tokio::time::timeout(limit, s.read_u32()).await.map_err(|e| fail(&host, &e))?.map_err(|e| fail(&host, &e))?;
                if len > 1 << 20 {
                    return Err(fail(&host, &"réponse trop grande"));
                }
                let mut buf = len.to_be_bytes().to_vec();
                buf.resize(4 + len as usize, 0);
                s.read_exact(&mut buf[4..]).await.map_err(|e| fail(&host, &e))?;
                Ok(buf)
            }
            NetworkProtocol::Udp => {
                let sock = tokio::net::UdpSocket::bind("0.0.0.0:0").await.map_err(|e| fail(&host, &e))?;
                sock.send_to(&req.data, addr).await.map_err(|e| fail(&host, &e))?;
                let mut buf = vec![0u8; 0xbb80];
                let n = tokio::time::timeout(limit, sock.recv(&mut buf)).await.map_err(|e| fail(&host, &e))?.map_err(|e| fail(&host, &e))?;
                let mut out = (n as u32).to_be_bytes().to_vec();
                out.extend_from_slice(&buf[..n]);
                Ok(out)
            }
            _ => Err(fail(&host, &"proxy KDC non pris en charge")),
        }
    }
}

/// Domaine Kerberos (realm) d'un compte, s'il est connu : `corp.local\\user`,
/// `user@corp.local`, ou un nom NetBIOS qui correspond au domaine de la session Windows.
fn kerberos_realm(username: &str) -> Option<String> {
    let username = clean_user(username);
    let domain = match (username.split_once('\\'), username.split_once('@')) {
        (Some((d, _)), _) => d.to_string(),
        (None, Some((_, d))) => d.to_string(),
        _ => return None,
    };
    if domain.contains('.') {
        return Some(domain);
    }
    let same_domain = std::env::var("USERDOMAIN").is_ok_and(|d| d.eq_ignore_ascii_case(&domain));
    std::env::var("USERDNSDOMAIN").ok().filter(|_| same_domain)
}

/// Kerberos si un contrôleur de domaine est joignable pour ce compte, sinon NTLM.
async fn kerberos_for(username: &str) -> Option<ironrdp_connector::credssp::KerberosConfig> {
    let realm = kerberos_realm(username)?;
    // Contrôleur trouvé par la configuration Windows ou les enregistrements DNS SRV du domaine.
    tokio::task::spawn_blocking(move || ironrdp_connector::sspi::detect_kdc_url(&realm))
        .await
        .ok()
        .flatten()?;
    let computer = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "LoggedIn".into());
    ironrdp_connector::credssp::KerberosConfig::new_with_kdc_url(None, computer).ok()
}

/// Connexion avec Kerberos quand c'est possible, puis NTLM si Kerberos échoue
/// (comptes locaux, serveurs hors domaine).
async fn connect(
    p: &RdpParams,
    clip: &ClipSetup,
) -> Result<(ConnectionResult, Upgraded, String), String> {
    let Some(krb) = kerberos_for(&p.username).await else {
        return connect_once(p, clip, None).await;
    };
    match connect_once(p, clip, Some(krb)).await {
        Err(e) if e.starts_with("Authentification refusée") => connect_once(p, clip, None)
            .await
            .map_err(|ntlm| format!("{ntlm} (Kerberos : {e})")),
        other => other,
    }
}

async fn connect_once(
    p: &RdpParams,
    clip: &ClipSetup,
    kerberos: Option<ironrdp_connector::credssp::KerberosConfig>,
) -> Result<(ConnectionResult, Upgraded, String), String> {
    let addr = format!("{}:{}", p.host, p.port);
    let stream = tokio::time::timeout(Duration::from_secs(15), TcpStream::connect(&addr))
        .await
        .map_err(|_| format!("{addr} ne répond pas."))?
        .map_err(|e| err(&format!("Connexion à {addr} impossible"), e))?;
    // Comme mstsc : chaque clic, touche ou mouvement part aussitôt (pas d'algorithme de Nagle,
    // qui retient les petits paquets en attendant l'accusé du précédent).
    let _ = stream.set_nodelay(true);
    let client_addr = stream.local_addr().map_err(|e| err("Adresse locale", e))?;
    let mut framed = TokioFramed::new(stream);
    let mut connector = ClientConnector::new(config(p)?, client_addr);
    if let Some(channel) = clip.channel() {
        connector.attach_static_channel(channel);
    }
    // Canal « Display Control » : le serveur adapte sa résolution à la taille de l'onglet.
    connector.attach_static_channel(
        ironrdp_dvc::DrdynvcClient::new()
            .with_dynamic_channel(ironrdp_displaycontrol::client::DisplayControlClient::new(|_| Ok(Vec::new()))),
    );
    if p.audio {
        connector.attach_static_channel(ironrdp_rdpsnd::client::Rdpsnd::new(audio_backend()));
    }
    // Windows n'envoie le son que si le canal des périphériques (rdpdr) est présent.
    if p.audio || p.drives || p.printers {
        connector.attach_static_channel(devices_channel(p)?);
    }

    let should_upgrade = ironrdp_tokio::connect_begin(&mut framed, &mut connector)
        .await
        .map_err(|e| err("Négociation RDP", e))?;
    let (stream, leftover) = framed.into_inner();
    let (tls, cert) = ironrdp_tls::upgrade(stream, &p.host)
        .await
        .map_err(|e| err("TLS", e))?;
    let upgraded = ironrdp_tokio::mark_as_upgraded(should_upgrade, &mut connector);

    let key = ironrdp_tls::extract_tls_server_public_key(&cert)
        .ok_or("Clé publique du serveur introuvable.")?
        .to_owned();
    let fingerprint = format!(
        "SHA256:{}",
        base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD_NO_PAD,
            Sha256::digest(&key)
        )
    );
    if let Some(known) = &p.known_fingerprint
        && known != &fingerprint
    {
        return Err(format!(
            "Le certificat du serveur a changé (attendu {known}, reçu {fingerprint}). Si le serveur a été réinstallé, oubliez l'empreinte dans le panneau d'infos."
        ));
    }

    let erased: Box<dyn AsyncReadWrite + Unpin + Send + Sync> = Box::new(tls);
    let mut framed = TokioFramed::new_with_leftover(erased, leftover);
    let outcome = ironrdp_tokio::connect_finalize(
        upgraded,
        connector,
        &mut framed,
        &mut KdcClient,
        p.host.as_str().into(),
        key,
        kerberos,
    )
    .await
    .map_err(|e| auth_error(&e.report().to_string()))?;
    let result = outcome
        .into_connected()
        .map_err(|e| err("Connexion RDP", e))?;
    Ok((result, framed, fingerprint))
}

/// Presse-papiers texte (format CF_UNICODETEXT) partagé avec le serveur.
///
/// Le canal CLIPRDR appelle ce backend depuis la boucle de session : il ne fait
/// que transmettre les événements à cette boucle, qui lit et écrit le
/// presse-papiers de Windows (arboard) et répond au serveur.
#[derive(Debug)]
enum ClipEvent {
    /// Le serveur a du texte à proposer (copie faite sur le bureau distant).
    RemoteHasText,
    /// Le serveur veut coller : il demande notre texte.
    DataRequested(ClipboardFormatId),
    /// Texte reçu du serveur.
    RemoteText(String),
    /// Canal prêt : on annonce notre presse-papiers.
    Ready,
}

/// Presse-papiers de la session : coupé, texte seul (arboard), ou complet sous Windows
/// (texte, images et fichiers, par le presse-papiers natif d'IronRDP).
enum ClipSetup {
    Off,
    Text(mpsc::UnboundedSender<ClipEvent>),
    #[cfg(windows)]
    Native(Box<dyn ironrdp_cliprdr::backend::CliprdrBackendFactory + Send>),
}

impl ClipSetup {
    fn channel(&self) -> Option<CliprdrClient> {
        match self {
            Self::Off => None,
            Self::Text(tx) => Some(CliprdrClient::new(Box::new(ClipBackend { tx: tx.clone() }))),
            #[cfg(windows)]
            Self::Native(factory) => Some(CliprdrClient::new(Box::new(LoggedBackend(factory.build_cliprdr_backend())))),
        }
    }
}

/// Presse-papiers Windows natif : il vit sur son propre fil, avec une boucle de messages
/// (fenêtre cachée qui suit le presse-papiers, OLE pour coller des fichiers dans l'Explorateur).
#[cfg(windows)]
mod native_clip {
    use ironrdp_cliprdr::backend::{ClipboardMessage, ClipboardMessageProxy, CliprdrBackendFactory};
    use tokio::sync::mpsc;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, TRUE, WPARAM};
    use windows::Win32::System::Ole::{OleInitialize, OleUninitialize};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, EnumThreadWindows, GetMessageW, MSG, PostThreadMessageW, SendMessageW, TranslateMessage, WM_ACTIVATEAPP, WM_QUIT,
    };

    #[derive(Debug)]
    struct Proxy(mpsc::UnboundedSender<ClipboardMessage>);

    impl ClipboardMessageProxy for Proxy {
        fn send_clipboard_message(&self, message: ClipboardMessage) {
            let _ = self.0.send(message);
        }
    }

    /// Fil du presse-papiers ; il s'arrête quand la session se ferme.
    pub struct ClipThread {
        thread_id: u32,
        join: Option<std::thread::JoinHandle<()>>,
    }

    pub fn start(
        tx: mpsc::UnboundedSender<ClipboardMessage>,
    ) -> Result<(ClipThread, Box<dyn CliprdrBackendFactory + Send>), String> {
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let join = std::thread::Builder::new()
            .name("presse-papiers RDP".into())
            .spawn(move || {
                // Coller des fichiers venus du serveur exige un fil STA avec OLE : un fil neuf
                // n'en a pas, et le module le laisse alors en MTA (fichiers désactivés).
                // SAFETY: premier appel COM de ce fil, équilibré par OleUninitialize plus bas.
                let ole = unsafe { OleInitialize(None) }.is_ok();
                if !ole {
                    log::warn!("Presse-papiers Windows : OLE indisponible, les fichiers du serveur ne pourront pas être collés.");
                }
                match ironrdp_cliprdr_native::WinClipboard::with_file_transfer(Proxy(tx), true) {
                    Ok(clipboard) => {
                        // SAFETY: appel sans paramètre, toujours valide.
                        let thread_id = unsafe { GetCurrentThreadId() };
                        mark_inactive(thread_id);
                        let _ = ready_tx.send(Ok((thread_id, clipboard.backend_factory())));
                        let mut msg = MSG::default();
                        // SAFETY: boucle de messages standard du fil qui possède la fenêtre.
                        while unsafe { GetMessageW(&mut msg, None, 0, 0) }.as_bool() {
                            unsafe {
                                let _ = TranslateMessage(&msg);
                                DispatchMessageW(&msg);
                            }
                        }
                        // La fenêtre et OLE sont libérés sur le fil qui les a créés.
                        drop(clipboard);
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(format!("Presse-papiers Windows : {e}")));
                    }
                }
                if ole {
                    // SAFETY: équilibre l'OleInitialize réussi de ce même fil.
                    unsafe { OleUninitialize() };
                }
            })
            .map_err(|e| format!("Presse-papiers Windows : {e}"))?;
        let (thread_id, factory) = ready_rx
            .recv()
            .map_err(|_| "Presse-papiers Windows : démarrage interrompu.".to_string())??;
        Ok((ClipThread { thread_id, join: Some(join) }, factory))
    }

    /// IronRDP n'envoie une copie faite sur le PC que si sa fenêtre cachée se croit inactive :
    /// il s'attend à vivre sur le fil de la fenêtre principale, qui reçoit WM_ACTIVATEAPP.
    /// Sur ce fil à part, ce message n'arrive jamais et la fenêtre resterait « active » :
    /// aucune copie locale ne partirait vers le serveur. On la déclare donc inactive ; une
    /// copie venant du serveur reste reconnue, car c'est alors cette fenêtre qui possède
    /// le presse-papiers.
    fn mark_inactive(thread_id: u32) {
        unsafe extern "system" fn each(window: HWND, _: LPARAM) -> BOOL {
            // SAFETY: fenêtre de ce fil, message traité tout de suite par sa procédure.
            unsafe { SendMessageW(window, WM_ACTIVATEAPP, Some(WPARAM(0)), Some(LPARAM(0))) };
            TRUE
        }
        // SAFETY: énumère les fenêtres du fil courant, la fonction de rappel ne garde rien.
        let _ = unsafe { EnumThreadWindows(thread_id, Some(each), LPARAM(0)) };
    }

    impl Drop for ClipThread {
        fn drop(&mut self) {
            // SAFETY: le fil a une file de messages (sa fenêtre est créée avant l'envoi de son identifiant).
            let _ = unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) };
            if let Some(join) = self.join.take() {
                let _ = join.join();
            }
        }
    }
}

/// Transmet au canal presse-papiers une demande du presse-papiers Windows natif.
fn native_clip_frames(
    stage: &mut ironrdp_session::ActiveStage,
    message: ironrdp_cliprdr::backend::ClipboardMessage,
) -> Option<Vec<u8>> {
    use ironrdp_cliprdr::backend::ClipboardMessage as M;
    let clip = stage.get_svc_processor_mut::<CliprdrClient>()?;
    log::info!("Presse-papiers RDP : {}", clip_message_kind(&message));
    let messages = match message {
        M::SendInitiateCopy(formats) => clip.initiate_copy(&formats),
        M::SendInitiateFileCopy(files) => clip.initiate_file_copy(files),
        M::SendFormatData(response) => clip.submit_format_data(response),
        M::SendInitiatePaste(format) => clip.initiate_paste(format),
        M::SendFileContentsRequest(request) => clip.request_file_contents(request),
        M::SendFileContentsResponse(response) => clip.submit_file_contents(response),
        M::Error(e) => {
            log::warn!("Presse-papiers Windows : {e}");
            return None;
        }
    };
    let messages = messages.map_err(|e| log::warn!("Presse-papiers RDP : {e}")).ok()?;
    stage
        .process_svc_processor_messages(messages)
        .map_err(|e| log::warn!("Presse-papiers RDP : {e}"))
        .ok()
}

/// Nom court d'un message du presse-papiers, pour le journal (sans son contenu).
fn clip_message_kind(message: &ironrdp_cliprdr::backend::ClipboardMessage) -> String {
    use ironrdp_cliprdr::backend::ClipboardMessage as M;
    match message {
        M::SendInitiateCopy(formats) => format!("copie locale ({} formats)", formats.len()),
        M::SendInitiateFileCopy(files) => format!("copie locale de {} fichier(s)", files.len()),
        M::SendFormatData(_) => "envoi de données".into(),
        M::SendInitiatePaste(format) => format!("collage demandé (format {})", format.value()),
        M::SendFileContentsRequest(_) => "lecture d'un fichier du serveur".into(),
        M::SendFileContentsResponse(_) => "envoi d'un fichier au serveur".into(),
        M::Error(e) => format!("erreur ({e})"),
    }
}

/// Libère les verrous de fichiers expirés du presse-papiers.
fn clip_timeouts(stage: &mut ironrdp_session::ActiveStage) -> Option<Vec<u8>> {
    let clip = stage.get_svc_processor_mut::<CliprdrClient>()?;
    let messages = clip.drive_timeouts().ok()?;
    let frame = stage.process_svc_processor_messages(messages).ok()?;
    (!frame.is_empty()).then_some(frame)
}

/// Enveloppe du presse-papiers natif qui note dans le journal ce que fait le serveur
/// (jamais le contenu copié), pour diagnostiquer un copier-coller qui ne passe pas.
#[cfg(windows)]
#[derive(Debug)]
struct LoggedBackend(Box<dyn CliprdrBackend>);

#[cfg(windows)]
impl ironrdp_pdu::AsAny for LoggedBackend {
    fn as_any(&self) -> &dyn std::any::Any {
        self
    }
    fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
        self
    }
}

#[cfg(windows)]
impl CliprdrBackend for LoggedBackend {
    fn temporary_directory(&self) -> &str {
        self.0.temporary_directory()
    }
    fn client_capabilities(&self) -> ClipboardGeneralCapabilityFlags {
        self.0.client_capabilities()
    }
    fn on_ready(&mut self) {
        log::info!("Presse-papiers RDP : canal prêt");
        self.0.on_ready()
    }
    fn on_request_format_list(&mut self) {
        self.0.on_request_format_list()
    }
    fn on_format_list_response(&mut self, ok: bool) {
        if !ok {
            log::warn!("Presse-papiers RDP : le serveur a refusé notre liste de formats");
        }
        self.0.on_format_list_response(ok)
    }
    fn on_process_negotiated_capabilities(&mut self, capabilities: ClipboardGeneralCapabilityFlags) {
        log::info!("Presse-papiers RDP : capacités négociées {capabilities:?}");
        self.0.on_process_negotiated_capabilities(capabilities)
    }
    fn on_remote_copy(&mut self, available_formats: &[ClipboardFormat]) {
        log::info!("Presse-papiers RDP : copie sur le serveur ({} formats)", available_formats.len());
        self.0.on_remote_copy(available_formats)
    }
    fn on_format_data_request(&mut self, request: FormatDataRequest) {
        log::info!("Presse-papiers RDP : le serveur colle (format {})", request.format.value());
        self.0.on_format_data_request(request)
    }
    fn on_format_data_response(&mut self, response: FormatDataResponse<'_>) {
        if response.is_error() {
            log::warn!("Presse-papiers RDP : le serveur n'a pas fourni les données demandées");
        }
        self.0.on_format_data_response(response)
    }
    fn on_file_contents_request(&mut self, request: FileContentsRequest) {
        self.0.on_file_contents_request(request)
    }
    fn on_file_contents_response(&mut self, response: FileContentsResponse<'_>) {
        self.0.on_file_contents_response(response)
    }
    fn on_lock(&mut self, data_id: LockDataId) {
        self.0.on_lock(data_id)
    }
    fn on_unlock(&mut self, data_id: LockDataId) {
        self.0.on_unlock(data_id)
    }
    fn on_remote_file_list(&mut self, files: &[ironrdp_cliprdr::pdu::FileDescriptor], clip_data_id: Option<u32>) {
        log::info!("Presse-papiers RDP : {} fichier(s) proposé(s) par le serveur", files.len());
        self.0.on_remote_file_list(files, clip_data_id)
    }
    fn on_outgoing_locks_cleared(&mut self, clip_data_ids: &[LockDataId]) {
        self.0.on_outgoing_locks_cleared(clip_data_ids)
    }
    fn on_outgoing_locks_expired(&mut self, clip_data_ids: &[LockDataId]) {
        self.0.on_outgoing_locks_expired(clip_data_ids)
    }
    fn now_ms(&self) -> u64 {
        self.0.now_ms()
    }
    fn elapsed_ms(&self, since: u64) -> u64 {
        self.0.elapsed_ms(since)
    }
}

#[derive(Debug)]
struct ClipBackend {
    tx: mpsc::UnboundedSender<ClipEvent>,
}

impl ironrdp_pdu::AsAny for ClipBackend {
    fn as_any(&self) -> &dyn std::any::Any {
        self
    }
    fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
        self
    }
}

impl CliprdrBackend for ClipBackend {
    fn temporary_directory(&self) -> &str {
        ".cliprdr"
    }
    fn client_capabilities(&self) -> ClipboardGeneralCapabilityFlags {
        ClipboardGeneralCapabilityFlags::empty()
    }
    fn on_ready(&mut self) {}
    fn on_request_format_list(&mut self) {
        let _ = self.tx.send(ClipEvent::Ready);
    }
    fn on_process_negotiated_capabilities(&mut self, _: ClipboardGeneralCapabilityFlags) {}
    fn on_remote_copy(&mut self, formats: &[ClipboardFormat]) {
        if formats.iter().any(|f| f.id == ClipboardFormatId::CF_UNICODETEXT) {
            let _ = self.tx.send(ClipEvent::RemoteHasText);
        }
    }
    fn on_format_data_request(&mut self, request: FormatDataRequest) {
        let _ = self.tx.send(ClipEvent::DataRequested(request.format));
    }
    fn on_format_data_response(&mut self, response: FormatDataResponse<'_>) {
        if !response.is_error()
            && let Ok(text) = response.to_unicode_string()
        {
            let _ = self.tx.send(ClipEvent::RemoteText(text));
        }
    }
    fn on_file_contents_request(&mut self, _: FileContentsRequest) {}
    fn on_file_contents_response(&mut self, _: FileContentsResponse<'_>) {}
    fn on_lock(&mut self, _: LockDataId) {}
    fn on_unlock(&mut self, _: LockDataId) {}
}

/// Accès au presse-papiers du PC (absent si l'environnement n'en a pas).
struct LocalClipboard {
    board: Option<arboard::Clipboard>,
    /// Dernier texte échangé, pour ne pas renvoyer au serveur ce qu'il vient de nous donner.
    last: Option<String>,
}

impl LocalClipboard {
    fn new() -> Self {
        Self { board: arboard::Clipboard::new().ok(), last: None }
    }
    fn get(&mut self) -> Option<String> {
        self.board.as_mut()?.get_text().ok().filter(|t| !t.is_empty())
    }
    fn set(&mut self, text: String) {
        if let Some(b) = self.board.as_mut() {
            let _ = b.set_text(text.clone());
        }
        self.last = Some(text);
    }
    /// Texte local nouveau depuis le dernier échange.
    fn changed(&mut self) -> Option<String> {
        let t = self.get()?;
        (self.last.as_deref() != Some(t.as_str())).then(|| {
            self.last = Some(t.clone());
            t
        })
    }
}

/// Lecture du son du serveur sur la sortie audio par défaut du PC.
#[cfg(windows)]
fn audio_backend() -> Box<dyn ironrdp_rdpsnd::client::RdpsndClientHandler> {
    Box::new(ironrdp_rdpsnd_native::cpal::RdpsndBackend::new())
}

/// Hors Windows (développement et tests) : canal négocié, son ignoré.
#[cfg(not(windows))]
fn audio_backend() -> Box<dyn ironrdp_rdpsnd::client::RdpsndClientHandler> {
    Box::new(ironrdp_rdpsnd::client::NoopRdpsndBackend)
}

/// Canal des périphériques : lecteurs (A: à Z:) et imprimante par défaut, seulement si
/// l'utilisateur l'a demandé. Les chemins envoyés par le serveur sont validés par
/// ironrdp-rdpdr-native (pas de « .. », de lien ni de périphérique DOS).
#[cfg(windows)]
fn devices_channel(p: &RdpParams) -> Result<ironrdp_rdpdr::Rdpdr, String> {
    use ironrdp_rdpdr::RdpdrBackendFactory;
    use ironrdp_rdpdr_native::{LogicalDriveSelection, WindowsRdpdrBackendFactory};
    let mut factory = WindowsRdpdrBackendFactory::from_drives(Vec::new()).map_err(|e| err("Lecteurs", e))?;
    if p.drives {
        factory = factory
            .with_logical_drives(LogicalDriveSelection::from_letters(true, []))
            .map_err(|e| err("Lecteurs", e))?;
    }
    if p.printers {
        factory = factory.with_default_printer(true);
    }
    let drives = factory.initial_drives();
    let product = factory.build_rdpdr_backend().map_err(|e| err("Périphériques", e))?;
    let printers = product.printers().to_vec();
    let (backend, _) = product.into_parts();
    let mut rdpdr = ironrdp_rdpdr::Rdpdr::new(backend, "LoggedIn".into());
    if p.drives {
        rdpdr = rdpdr.with_drives(Some(drives));
    }
    for printer in printers {
        rdpdr = rdpdr.with_redirected_printer(printer);
    }
    Ok(rdpdr)
}

/// Hors Windows : canal présent (nécessaire au son), aucun périphérique partagé.
#[cfg(not(windows))]
fn devices_channel(_p: &RdpParams) -> Result<ironrdp_rdpdr::Rdpdr, String> {
    Ok(ironrdp_rdpdr::Rdpdr::new(Box::new(ironrdp_rdpdr::NoopRdpdrBackend), "LoggedIn".into()))
}

/// Réponses des lecteurs et de l'imprimante terminées en arrière-plan, à envoyer au serveur.
fn devices_frames(stage: &mut ironrdp_session::ActiveStage) -> Option<Vec<u8>> {
    let rdpdr = stage.get_svc_processor_mut::<ironrdp_rdpdr::Rdpdr>()?;
    let messages = rdpdr.poll_deferred_messages().ok()?;
    if messages.is_empty() {
        return None;
    }
    stage
        .process_svc_processor_messages(ironrdp_svc::SvcProcessorMessages::<ironrdp_rdpdr::Rdpdr>::new(messages))
        .ok()
}

/// Exécute une action du canal presse-papiers et renvoie les trames à écrire.
fn clip_frames(
    stage: &mut ironrdp_session::ActiveStage,
    f: impl FnOnce(&mut CliprdrClient) -> ironrdp_pdu::PduResult<ironrdp_cliprdr::CliprdrSvcMessages<ironrdp_cliprdr::Client>>,
) -> Option<Vec<u8>> {
    let clip = stage.get_svc_processor_mut::<CliprdrClient>()?;
    let messages = f(clip).ok()?;
    stage.process_svc_processor_messages(messages).ok()
}

/// Délai laissé au serveur, après la connexion, pour ouvrir son canal de redimensionnement.
const RESIZE_GRACE: Duration = Duration::from_secs(5);

/// Que faire d'une taille demandée par l'onglet et pas encore appliquée.
#[derive(Debug, PartialEq)]
enum ResizeStep {
    /// Déjà à cette taille.
    Done,
    /// Le canal est prêt : on envoie la demande au serveur.
    Send(u32, u32),
    /// Canal pas encore ouvert : on garde la demande.
    Wait,
    /// Le serveur ne redimensionne pas : l'onglet reconnectera.
    Unsupported(u32, u32),
}

fn resize_step(wanted: (u32, u32), current: (u32, u32), channel_ready: bool, since_connect: Duration) -> ResizeStep {
    if wanted == current {
        ResizeStep::Done
    } else if channel_ready {
        ResizeStep::Send(wanted.0, wanted.1)
    } else if since_connect < RESIZE_GRACE {
        ResizeStep::Wait
    } else {
        ResizeStep::Unsupported(wanted.0, wanted.1)
    }
}

/// Taille acceptée par le canal Display Control : largeur paire, de 200 à 8192 pixels.
fn fit_size(width: u16, height: u16) -> (u32, u32) {
    let width = u32::from(width).clamp(200, 8192) & !1;
    let height = u32::from(height).clamp(200, 8192);
    (width, height)
}

/// Message d'une image : en-tête puis chaque zone modifiée (bornée à l'écran actuel).
fn frame_message(image: &DecodedImage, rects: &[InclusiveRectangle]) -> Vec<u8> {
    let (iw, ih) = (image.width(), image.height());
    let rects: Vec<InclusiveRectangle> = rects
        .iter()
        .filter(|r| r.left < iw && r.top < ih && r.left <= r.right && r.top <= r.bottom)
        .map(|r| InclusiveRectangle {
            left: r.left,
            top: r.top,
            right: r.right.min(iw - 1),
            bottom: r.bottom.min(ih - 1),
        })
        .collect();
    let pixels: usize = rects.iter().map(|r| usize::from(r.width()) * usize::from(r.height()) * 4 + 8).sum();
    let mut out = Vec::with_capacity(6 + pixels);
    for v in [iw, ih, rects.len() as u16] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    let stride = image.stride();
    let data = image.data();
    for r in &rects {
        let w = r.width();
        for v in [r.left, r.top, w, r.height()] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for y in r.top..=r.bottom {
            let start = usize::from(y) * stride + usize::from(r.left) * 4;
            let at = out.len();
            out.extend_from_slice(&data[start..start + usize::from(w) * 4]);
            // Opaque : le canevas n'a pas de transparence.
            for px in out[at..].chunks_exact_mut(4) {
                px[3] = 255;
            }
        }
    }
    out
}

/// Plus grand curseur accepté par la page ; au-delà, flèche normale.
const MAX_CURSOR: u16 = 128;

/// Message texte du pointeur pour l'onglet : `{"c":"default"}`, `{"c":"none"}` ou
/// `{"c":"url","url":"data:image/png;base64,…","x":…,"y":…}` (point actif).
fn cursor_message(pointer: Option<&DecodedPointer>) -> String {
    let Some(p) = pointer else {
        return r#"{"c":"none"}"#.into();
    };
    let (w, h) = (p.width, p.height);
    let len = usize::from(w) * usize::from(h) * 4;
    if w == 0 || h == 0 {
        return r#"{"c":"none"}"#.into();
    }
    if w > MAX_CURSOR || h > MAX_CURSOR || p.bitmap_data.len() < len {
        return r#"{"c":"default"}"#.into();
    }
    let mut png_data = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut png_data, u32::from(w), u32::from(h));
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let written = enc
            .write_header()
            .and_then(|mut wr| wr.write_image_data(&p.bitmap_data[..len]));
        if written.is_err() {
            return r#"{"c":"default"}"#.into();
        }
    }
    use base64::Engine as _;
    let url = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&png_data)
    );
    serde_json::json!({
        "c": "url",
        "url": url,
        "x": p.hotspot_x.min(w - 1),
        "y": p.hotspot_y.min(h - 1),
    })
    .to_string()
}

fn union(a: &InclusiveRectangle, b: &InclusiveRectangle) -> InclusiveRectangle {
    InclusiveRectangle {
        left: a.left.min(b.left),
        top: a.top.min(b.top),
        right: a.right.max(b.right),
        bottom: a.bottom.max(b.bottom),
    }
}

fn area(r: &InclusiveRectangle) -> u64 {
    u64::from(r.width()) * u64::from(r.height())
}

/// Ajoute une zone modifiée : on garde des zones séparées (une sélection ou une horloge
/// ne renvoient pas tout l'écran), fusionnées seulement quand cela ne coûte presque rien.
fn add_dirty(dirty: &mut Vec<InclusiveRectangle>, r: InclusiveRectangle) {
    let mut r = r;
    let mut i = 0;
    while i < dirty.len() {
        let u = union(&dirty[i], &r);
        if area(&u) <= area(&dirty[i]) + area(&r) + 1024 {
            r = u;
            dirty.swap_remove(i);
            i = 0;
        } else {
            i += 1;
        }
    }
    dirty.push(r);
    if dirty.len() > MAX_RECTS {
        let all = dirty.iter().skip(1).fold(dirty[0].clone(), |a, b| union(&a, b));
        dirty.clear();
        dirty.push(all);
    }
}

/// Ctrl, Maj et Alt : (scancode gauche, scancode droit, touche virtuelle gauche, droite).
const MODIFIERS: [(u16, u16, i32, i32); 3] = [(0x1d, 0xe01d, 0xA2, 0xA3), (0x2a, 0x36, 0xA0, 0xA1), (0x38, 0xe038, 0xA4, 0xA5)];

/// Touche physiquement enfoncée sur ce PC (Windows : état réel, quel que soit le focus).
#[cfg(windows)]
fn physically_down(vk: i32) -> bool {
    // SAFETY: simple lecture de l'état du clavier.
    unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(vk) as u16 & 0x8000 != 0 }
}

/// Met Ctrl, Maj et Alt du serveur dans l'état voulu (`wanted` : touche gauche, droite).
fn sync_modifiers(input: &mut Database, wanted: [(bool, bool); 3]) -> Vec<Operation> {
    let mut ops = Vec::new();
    for ((left, right, _, _), (want_left, want_right)) in MODIFIERS.into_iter().zip(wanted) {
        for (code, want) in [(left, want_left), (right, want_right)] {
            let s = Scancode::from_u16(code);
            match (want, input.is_key_pressed(s)) {
                (true, false) => ops.push(Operation::KeyPressed(s)),
                (false, true) => ops.push(Operation::KeyReleased(s)),
                _ => {}
            }
        }
    }
    ops
}

/// État voulu des modificateurs d'après l'interface (côté gauche si le serveur n'en a aucun
/// d'appuyé ; sinon on garde le côté déjà appuyé).
fn wanted_modifiers(input: &Database, ctrl: bool, shift: bool, alt: bool) -> [(bool, bool); 3] {
    #[cfg(windows)]
    {
        // Sous Windows, l'état réel des touches fait foi (gauche et droite distinctes) :
        // l'état vu par la page peut être en retard d'un changement de focus.
        let _ = (input, ctrl, shift, alt);
        MODIFIERS.map(|(_, _, l, r)| (physically_down(l), physically_down(r)))
    }
    #[cfg(not(windows))]
    {
        let mut i = 0;
        [ctrl, shift, alt].map(|want| {
            let (l, r, _, _) = MODIFIERS[i];
            i += 1;
            let (pl, pr) = (input.is_key_pressed(Scancode::from_u16(l)), input.is_key_pressed(Scancode::from_u16(r)));
            if !want {
                (false, false)
            } else if pl || pr {
                (pl, pr)
            } else {
                (true, false)
            }
        })
    }
}

/// Entrées de l'interface converties en événements RDP, dans l'ordre.
fn input_events(input: &mut Database, ops: Vec<InputOp>, image: &DecodedImage) -> Vec<FastPathInputEvent> {
    use ironrdp_pdu::input::fast_path::KeyboardFlags;
    let (width, height) = (image.width(), image.height());
    let mut events: Vec<FastPathInputEvent> = Vec::new();
    for op in ops {
        match op {
            InputOp::ReleaseAll => events.extend(input.release_all()),
            InputOp::Mods { ctrl, shift, alt } => {
                let wanted = wanted_modifiers(input, ctrl, shift, alt);
                let sync = sync_modifiers(input, wanted);
                events.extend(input.apply(sync));
            }
            InputOp::Locks { num, caps, scroll } => events.push(ironrdp_input::synchronize_event(scroll, num, caps, false)),
            InputOp::Pause => {
                // Comme mstsc : Ctrl « étendu 1 » puis Verr. Num, appuyés puis relâchés.
                events.push(FastPathInputEvent::KeyboardEvent(KeyboardFlags::EXTENDED1, 0x1d));
                events.push(FastPathInputEvent::KeyboardEvent(KeyboardFlags::empty(), 0x45));
                events.push(FastPathInputEvent::KeyboardEvent(KeyboardFlags::EXTENDED1 | KeyboardFlags::RELEASE, 0x1d));
                events.push(FastPathInputEvent::KeyboardEvent(KeyboardFlags::RELEASE, 0x45));
            }
            // Touche maintenue (répétition) : un simple nouvel appui, comme mstsc. La base
            // d'IronRDP enverrait relâchement + appui, ce qui casse Maj ou Ctrl maintenus
            // (et un Alt relâché seul ouvre les menus de Windows).
            InputOp::Key { code, down: true } if input.is_key_pressed(Scancode::from_u16(code)) => {
                let (extended, code) = Scancode::from_u16(code).as_u8();
                let flags = if extended { KeyboardFlags::EXTENDED } else { KeyboardFlags::empty() };
                events.push(FastPathInputEvent::KeyboardEvent(flags, code));
            }
            op => events.extend(input.apply(to_operation(op, width, height))),
        }
    }
    events
}

type UiLink = Option<(
    futures_util::stream::SplitSink<LinkStream, Message>,
    futures_util::stream::SplitStream<LinkStream>,
)>;

/// Prochain message de l'onglet (n'est appelé que si l'onglet est relié).
async fn next_message(ui: &mut UiLink) -> Option<Result<Message, tokio_tungstenite::tungstenite::Error>> {
    match ui {
        Some((_, rx)) => rx.next().await,
        None => std::future::pending().await,
    }
}

/// Arrête la tâche d'attente de l'onglet quand la session se termine.
struct AbortOnDrop(tokio::task::JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

fn to_operation(op: InputOp, width: u16, height: u16) -> Option<Operation> {
    match op {
        InputOp::Move { x, y } => Some(Operation::MouseMove(MousePosition {
            x: x.min(width.saturating_sub(1)),
            y: y.min(height.saturating_sub(1)),
        })),
        InputOp::Button { button, down } => MouseButton::from_web_button(button).map(|b| {
            if down {
                Operation::MouseButtonPressed(b)
            } else {
                Operation::MouseButtonReleased(b)
            }
        }),
        InputOp::Wheel { vertical, delta } => Some(Operation::WheelRotations(WheelRotations {
            is_vertical: vertical,
            rotation_units: delta,
        })),
        InputOp::Key { code, down } => {
            let s = Scancode::from_u16(code);
            Some(if down {
                Operation::KeyPressed(s)
            } else {
                Operation::KeyReleased(s)
            })
        }
        InputOp::Unicode { ch, down } => Some(if down {
            Operation::UnicodeKeyPressed(ch)
        } else {
            Operation::UnicodeKeyReleased(ch)
        }),
        InputOp::Mods { .. } | InputOp::Locks { .. } | InputOp::Pause | InputOp::ReleaseAll => None,
    }
}

/// Lance la session dans son propre fil d'exécution (les futures d'IronRDP ne sont pas `Send`).
pub fn spawn(
    p: RdpParams,
    link: FrameLink,
    commands: mpsc::UnboundedReceiver<Command>,
    emit: impl Fn(Event) + Send + Sync + 'static,
) {
    std::thread::Builder::new()
        .name("rdp".into())
        .spawn(move || {
            match tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            {
                Ok(rt) => rt.block_on(run(p, link, commands, emit)),
                Err(e) => emit(Event::Closed(Some(err("Démarrage", e)))),
            }
        })
        .expect("fil RDP");
}

/// Ouvre la session et la fait tourner jusqu'à sa fermeture.
async fn run(
    p: RdpParams,
    link: FrameLink,
    mut commands: mpsc::UnboundedReceiver<Command>,
    emit: impl Fn(Event) + Send + Sync + 'static,
) {
    let reason = session(&p, link, &mut commands, &emit).await.err();
    emit(Event::Closed(reason));
}

async fn session(
    p: &RdpParams,
    link: FrameLink,
    commands: &mut mpsc::UnboundedReceiver<Command>,
    emit: &(impl Fn(Event) + Sync),
) -> Result<(), String> {
    let (clip_tx, mut clip_rx) = mpsc::unbounded_channel();
    // Sous Windows, presse-papiers natif avec fichiers ; sinon (ou en cas d'échec) texte seul.
    #[cfg(windows)]
    let (mut native_rx, _native_thread, clip) = {
        let (native_tx, native_rx) = mpsc::unbounded_channel();
        match p.clipboard.then(|| native_clip::start(native_tx)) {
            Some(Ok((thread, factory))) => {
                log::info!("Presse-papiers Windows natif actif (texte, images, fichiers).");
                (native_rx, Some(thread), ClipSetup::Native(factory))
            }
            Some(Err(e)) => {
                log::warn!("{e} ; presse-papiers texte seul.");
                (native_rx, None, ClipSetup::Text(clip_tx))
            }
            None => (native_rx, None, ClipSetup::Off),
        }
    };
    // Hors Windows : pas de presse-papiers natif (l'émetteur reste vivant, la branche attend).
    #[cfg(not(windows))]
    let (_native_tx, mut native_rx) = mpsc::unbounded_channel::<ironrdp_cliprdr::backend::ClipboardMessage>();
    #[cfg(not(windows))]
    let clip = if p.clipboard { ClipSetup::Text(clip_tx) } else { ClipSetup::Off };
    let text_clip = matches!(clip, ClipSetup::Text(_));
    // L'onglet se relie pendant la connexion au serveur.
    let (link_tx, mut link_rx) = tokio::sync::oneshot::channel();
    let accept = tokio::spawn(async move {
        if let Some(ws) = link.accept().await {
            let _ = link_tx.send(ws);
        }
    });
    let _accept = AbortOnDrop(accept);
    let (result, framed, fingerprint) = connect(p, &clip).await?;
    let mut local_clip = if text_clip { LocalClipboard::new() } else { LocalClipboard { board: None, last: None } };
    let size = result.desktop_size;
    emit(Event::Connected {
        width: size.width,
        height: size.height,
        fingerprint,
    });

    let (mut reader, mut writer) = split_tokio_framed(framed);
    let mut image = DecodedImage::new(
        ironrdp_graphics::image_processing::PixelFormat::RgbA32,
        size.width,
        size.height,
    );
    let activation_factory = result.activation_factory;
    let mut stage = ActiveStageBuilder {
        static_channels: result.static_channels,
        user_channel_id: result.user_channel_id,
        io_channel_id: result.io_channel_id,
        message_channel_id: result.message_channel_id,
        share_id: result.share_id,
        compression_type: result.compression_type,
        enable_server_pointer: result.enable_server_pointer,
        pointer_software_rendering: result.pointer_software_rendering,
    }
    .build();
    let mut input = Database::new();
    // Tout l'écran est à envoyer dès que l'onglet est relié.
    let mut dirty: Vec<InclusiveRectangle> = vec![InclusiveRectangle {
        left: 0,
        top: 0,
        right: size.width.saturating_sub(1),
        bottom: size.height.saturating_sub(1),
    }];
    let mut ui: UiLink = None;
    let mut waiting_ui = true;
    let mut in_flight = 0u32;
    // Forme du pointeur à transmettre à l'onglet (la dernière l'emporte) et dernière envoyée.
    let mut cursor: Option<String> = None;
    let mut cursor_sent = String::new();
    // Le presse-papiers du PC est relu chaque seconde : une copie locale est
    // aussitôt proposée au serveur.
    let mut clip_poll = tokio::time::interval(Duration::from_secs(1));
    clip_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let text_format = [ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)];
    // Les accès aux lecteurs se terminent sur un autre fil : on relève leurs réponses.
    let share_devices = p.drives || p.printers;
    let mut devices_poll = tokio::time::interval(Duration::from_millis(10));
    devices_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    // Taille voulue par l'onglet, en attente tant que le serveur n'a pas ouvert son canal de
    // redimensionnement (il l'ouvre quelques instants après la connexion) : une demande faite
    // pendant ce temps (fenêtre agrandie, plein écran, onglet pas encore à sa taille) n'est
    // plus perdue.
    let mut wanted: Option<(u32, u32)> = None;
    let connected_at = tokio::time::Instant::now();
    let mut resize_poll = tokio::time::interval(Duration::from_millis(200));
    resize_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        let outputs = tokio::select! {
            ws = &mut link_rx, if waiting_ui => {
                waiting_ui = false;
                if let Ok(ws) = ws {
                    ui = Some(ws.split());
                }
                Vec::new()
            }
            msg = next_message(&mut ui), if ui.is_some() => {
                match msg {
                    Some(Ok(Message::Binary(_))) => {
                        in_flight = in_flight.saturating_sub(1);
                        Vec::new()
                    }
                    Some(Ok(Message::Text(text))) => match serde_json::from_str::<Vec<InputOp>>(&text) {
                        Ok(ops) => {
                            let events = input_events(&mut input, ops, &image);
                            stage.process_fastpath_input(&mut image, &events).map_err(|e| err("Entrée", e))?
                        }
                        Err(_) => Vec::new(),
                    },
                    Some(Ok(_)) => Vec::new(),
                    // Onglet fermé : la session se termine avec lui.
                    Some(Err(_)) | None => {
                        let out = stage.graceful_shutdown().map_err(|e| err("Fermeture", e))?;
                        for o in out {
                            if let ActiveStageOutput::ResponseFrame(f) = o {
                                let _ = writer.write_all(&f).await;
                            }
                        }
                        return Ok(());
                    }
                }
            }
            frame = reader.read_pdu() => {
                let (action, payload) = frame.map_err(|e| err("Lecture", e))?;
                stage.process(&mut image, action, &payload, None).map_err(|e| err("Session", e))?
            }
            cmd = commands.recv() => match cmd {
                None | Some(Command::Close) => {
                    let out = stage.graceful_shutdown().map_err(|e| err("Fermeture", e))?;
                    for o in out {
                        if let ActiveStageOutput::ResponseFrame(f) = o {
                            let _ = writer.write_all(&f).await;
                        }
                    }
                    return Ok(());
                }
                Some(Command::Input(ops)) => {
                    let events = input_events(&mut input, ops, &image);
                    stage.process_fastpath_input(&mut image, &events).map_err(|e| err("Entrée", e))?
                }
                Some(Command::Resize(width, height)) => {
                    wanted = Some(fit_size(width, height));
                    resize_poll.reset_immediately();
                    Vec::new()
                }
            },
            Some(ev) = clip_rx.recv() => {
                let frame = match ev {
                    ClipEvent::Ready => {
                        let _ = local_clip.changed();
                        clip_frames(&mut stage, |c| c.initiate_copy(&text_format))
                    }
                    ClipEvent::RemoteHasText => {
                        clip_frames(&mut stage, |c| c.initiate_paste(ClipboardFormatId::CF_UNICODETEXT))
                    }
                    ClipEvent::RemoteText(text) => {
                        local_clip.set(text);
                        None
                    }
                    ClipEvent::DataRequested(format) => {
                        let response = match local_clip.get() {
                            Some(t) if format == ClipboardFormatId::CF_UNICODETEXT => FormatDataResponse::new_unicode_string(&t),
                            _ => FormatDataResponse::new_error(),
                        };
                        clip_frames(&mut stage, |c| c.submit_format_data(response))
                    }
                };
                frame.map(|f| vec![ActiveStageOutput::ResponseFrame(f)]).unwrap_or_default()
            }
            _ = clip_poll.tick() => {
                if !text_clip {
                    clip_timeouts(&mut stage).map(|f| vec![ActiveStageOutput::ResponseFrame(f)]).unwrap_or_default()
                } else {
                match local_clip.changed() {
                    Some(_) => clip_frames(&mut stage, |c| c.initiate_copy(&text_format))
                        .map(|f| vec![ActiveStageOutput::ResponseFrame(f)])
                        .unwrap_or_default(),
                    None => Vec::new(),
                }
                }
            }
            Some(message) = native_rx.recv() => {
                native_clip_frames(&mut stage, message)
                    .map(|f| vec![ActiveStageOutput::ResponseFrame(f)])
                    .unwrap_or_default()
            }
            _ = resize_poll.tick(), if wanted.is_some() => {
                let target = wanted.unwrap_or_default();
                let current = (u32::from(image.width()), u32::from(image.height()));
                let ready = stage.display_control_capabilities().is_some();
                match resize_step(target, current, ready, connected_at.elapsed()) {
                    ResizeStep::Wait => Vec::new(),
                    ResizeStep::Done => {
                        wanted = None;
                        Vec::new()
                    }
                    ResizeStep::Send(width, height) => {
                        wanted = None;
                        match stage.encode_resize(width, height, None, None) {
                            Some(Ok(frame)) => vec![ActiveStageOutput::ResponseFrame(frame)],
                            Some(Err(e)) => {
                                log::warn!("Redimensionnement RDP : {e}");
                                Vec::new()
                            }
                            None => {
                                wanted = Some((width, height));
                                Vec::new()
                            }
                        }
                    }
                    ResizeStep::Unsupported(width, height) => {
                        wanted = None;
                        log::info!("Redimensionnement RDP non pris en charge par ce serveur : reconnexion à la taille de l'onglet.");
                        emit(Event::ResizeUnsupported {
                            width: u16::try_from(width).unwrap_or(u16::MAX),
                            height: u16::try_from(height).unwrap_or(u16::MAX),
                        });
                        Vec::new()
                    }
                }
            }
            _ = devices_poll.tick(), if share_devices => {
                devices_frames(&mut stage)
                    .map(|f| vec![ActiveStageOutput::ResponseFrame(f)])
                    .unwrap_or_default()
            }
            // Le pointeur change de forme : message court, sans attendre d'accusé.
            _ = std::future::ready(()), if cursor.is_some() && ui.is_some() => {
                if let (Some(message), Some((tx, _))) = (cursor.take(), ui.as_mut())
                    && message != cursor_sent
                {
                    if tx.send(Message::Text(message.clone().into())).await.is_err() {
                        ui = None;
                    }
                    cursor_sent = message;
                }
                Vec::new()
            }
            // Une image part dès qu'il y a du nouveau et que l'interface suit.
            _ = std::future::ready(()), if !dirty.is_empty() && in_flight < MAX_IN_FLIGHT && ui.is_some() => {
                let message = frame_message(&image, &dirty);
                dirty.clear();
                if let Some((tx, _)) = ui.as_mut() {
                    if tx.send(Message::Binary(message.into())).await.is_err() {
                        ui = None;
                    } else {
                        in_flight += 1;
                    }
                }
                Vec::new()
            }
        };

        for out in outputs {
            match out {
                ActiveStageOutput::ResponseFrame(frame) => writer
                    .write_all(&frame)
                    .await
                    .map_err(|e| err("Écriture", e))?,
                ActiveStageOutput::GraphicsUpdate(r) => add_dirty(&mut dirty, r),
                ActiveStageOutput::PointerDefault => cursor = Some(r#"{"c":"default"}"#.into()),
                ActiveStageOutput::PointerHidden => cursor = Some(cursor_message(None)),
                ActiveStageOutput::PointerBitmap(p) => cursor = Some(cursor_message(Some(&p))),
                ActiveStageOutput::Terminate(reason) => {
                    return Err(format!("Session fermée par le serveur ({reason})."));
                }
                ActiveStageOutput::DeactivateAll => {
                    // Réactivation (changement de résolution côté serveur…)
                    let mut activation = activation_factory.create();
                    let mut buf = ironrdp_pdu::WriteBuf::new();
                    loop {
                        let written = ironrdp_tokio::single_sequence_step_read(
                            &mut reader,
                            &mut activation,
                            &mut buf,
                        )
                        .await
                        .map_err(|e| err("Réactivation", e))?;
                        if written.size().is_some() {
                            writer
                                .write_all(buf.filled())
                                .await
                                .map_err(|e| err("Réactivation", e))?;
                        }
                        if let ironrdp_connector::connection_activation::ConnectionActivationState::Finalized {
                            desktop_size,
                            share_id,
                            enable_server_pointer,
                            pointer_software_rendering,
                            ..
                        } = activation.connection_activation_state()
                        {
                            image = DecodedImage::new(ironrdp_graphics::image_processing::PixelFormat::RgbA32, desktop_size.width, desktop_size.height);
                            dirty.clear();
                            stage.reactivate(
                                activation.io_channel_id(),
                                activation.user_channel_id(),
                                share_id,
                                enable_server_pointer,
                                pointer_software_rendering,
                                stage.static_channel_chunk_size(),
                            );
                            break;
                        }
                    }
                }
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resize_waits_for_channel_then_falls_back() {
        let ms = Duration::from_millis;
        // Déjà à la bonne taille : rien à faire.
        assert_eq!(resize_step((1920, 1080), (1920, 1080), false, ms(0)), ResizeStep::Done);
        // Juste après la connexion, le canal n'est pas encore là : on garde la demande.
        assert_eq!(resize_step((1920, 1080), (1024, 768), false, ms(300)), ResizeStep::Wait);
        // Canal prêt : la demande part.
        assert_eq!(resize_step((1920, 1080), (1024, 768), true, ms(300)), ResizeStep::Send(1920, 1080));
        assert_eq!(resize_step((1920, 1080), (1024, 768), true, ms(60_000)), ResizeStep::Send(1920, 1080));
        // Toujours pas de canal après le délai : le serveur ne sait pas redimensionner.
        assert_eq!(resize_step((1920, 1080), (1024, 768), false, RESIZE_GRACE), ResizeStep::Unsupported(1920, 1080));
        assert_eq!(fit_size(1921, 50), (1920, 200));
    }

    #[test]
    fn splits_domain_user() {
        assert_eq!(
            split_user("CORP\\admin"),
            ("admin".into(), Some("CORP".into()))
        );
        assert_eq!(split_user("admin"), ("admin".into(), None));
        assert_eq!(
            split_user("CORP\\corp.example\\adm-jdupont"),
            ("adm-jdupont".into(), Some("corp.example".into()))
        );
        assert_eq!(kerberos_realm("CORP\\corp.example\\adm-jdupont").as_deref(), Some("corp.example"));
    }

    #[test]
    fn realms() {
        assert_eq!(kerberos_realm("corp.example\\adm-jdupont").as_deref(), Some("corp.example"));
        assert_eq!(kerberos_realm("adm@corp.example").as_deref(), Some("corp.example"));
        assert_eq!(kerberos_realm("admin"), None);
    }

    #[test]
    fn auth_error_keeps_cause() {
        let m = auth_error("[CredSSP @ connector.rs:210] CredSSP, caused by: LogonDenied: the logon attempt failed");
        assert!(m.starts_with("Authentification refusée"), "{m}");
        assert!(m.contains("LogonDenied: the logon attempt failed"), "{m}");
        assert!(!m.contains("connector.rs"), "{m}");
        assert!(auth_error("[TLS] handshake failed").starts_with("Connexion RDP"));
    }

    /// Relie un faux onglet à la session : chaque image reçue est accusée puis transmise.
    fn test_link<T: Send + 'static>(
        out: mpsc::UnboundedSender<T>,
        map: impl Fn(&[u8]) -> T + Send + 'static,
    ) -> FrameLink {
        test_link_text(out, map, |_| None)
    }

    /// Comme `test_link`, et les messages texte (pointeur) passent par `text`.
    fn test_link_text<T: Send + 'static>(
        out: mpsc::UnboundedSender<T>,
        map: impl Fn(&[u8]) -> T + Send + 'static,
        text: impl Fn(&str) -> Option<T> + Send + 'static,
    ) -> FrameLink {
        let (link, port, token) = FrameLink::bind().unwrap();
        tokio::spawn(async move {
            let (ws, _) = tokio_tungstenite::connect_async(format!("ws://127.0.0.1:{port}/{token}")).await.unwrap();
            let (mut tx, mut rx) = ws.split();
            while let Some(Ok(m)) = rx.next().await {
                match m {
                    Message::Binary(f) => {
                        let _ = out.send(map(&f));
                        let _ = tx.send(Message::Binary(Vec::new().into())).await;
                    }
                    Message::Text(t) => {
                        if let Some(v) = text(&t) {
                            let _ = out.send(v);
                        }
                    }
                    _ => break,
                }
            }
        });
        link
    }

    #[test]
    fn dirty_zones_stay_apart() {
        let r = |left, top, right, bottom| InclusiveRectangle { left, top, right, bottom };
        let mut dirty = Vec::new();
        // Coins opposés (sélection, horloge) : deux zones, pas tout l'écran.
        add_dirty(&mut dirty, r(0, 0, 9, 9));
        add_dirty(&mut dirty, r(1900, 1060, 1919, 1079));
        assert_eq!(dirty.len(), 2);
        // Zone voisine : fusionnée.
        add_dirty(&mut dirty, r(10, 0, 19, 9));
        assert_eq!(dirty.len(), 2);
        assert!(dirty.iter().any(|d| (d.left, d.right) == (0, 19)));
        // Trop de zones : une seule enveloppe, qui couvre tout.
        for i in 0..23u16 {
            add_dirty(&mut dirty, r(i * 85, 20 + i * 45, i * 85 + 2, 22 + i * 45));
        }
        assert_eq!(dirty.len(), 24);
        add_dirty(&mut dirty, r(1000, 800, 1002, 802));
        assert_eq!(dirty.len(), 1);
        assert_eq!((dirty[0].left, dirty[0].top, dirty[0].right, dirty[0].bottom), (0, 0, 1919, 1079));
    }

    #[test]
    fn cursor_message_shapes() {
        assert_eq!(cursor_message(None), r#"{"c":"none"}"#);
        let arrow = DecodedPointer { width: 2, height: 2, hotspot_x: 5, hotspot_y: 1, bitmap_data: vec![255; 16] };
        let v: serde_json::Value = serde_json::from_str(&cursor_message(Some(&arrow))).unwrap();
        assert_eq!(v["c"], "url");
        assert_eq!(v["x"], 1, "point actif borné à l'image");
        assert_eq!(v["y"], 1);
        assert!(v["url"].as_str().unwrap().starts_with("data:image/png;base64,iVBORw0KGgo"));
        let big = DecodedPointer { width: 200, height: 200, hotspot_x: 0, hotspot_y: 0, bitmap_data: vec![0; 200 * 200 * 4] };
        assert_eq!(cursor_message(Some(&big)), r#"{"c":"default"}"#);
        let short = DecodedPointer { width: 4, height: 4, hotspot_x: 0, hotspot_y: 0, bitmap_data: vec![0; 8] };
        assert_eq!(cursor_message(Some(&short)), r#"{"c":"default"}"#);
        assert_eq!(cursor_message(Some(&DecodedPointer::new_invisible())), r#"{"c":"none"}"#);
    }

    #[test]
    fn frame_message_layout() {
        let mut image = DecodedImage::new(ironrdp_graphics::image_processing::PixelFormat::RgbA32, 64, 32);
        let rects = [
            InclusiveRectangle { left: 0, top: 0, right: 1, bottom: 1 },
            // Dépasse l'écran : bornée.
            InclusiveRectangle { left: 60, top: 30, right: 70, bottom: 40 },
        ];
        let _ = &mut image;
        let m = frame_message(&image, &rects);
        let u = |o: usize| u16::from_le_bytes([m[o], m[o + 1]]);
        assert_eq!((u(0), u(2), u(4)), (64, 32, 2));
        assert_eq!((u(6), u(8), u(10), u(12)), (0, 0, 2, 2));
        let second = 6 + 8 + 2 * 2 * 4;
        assert_eq!((u(second), u(second + 2), u(second + 4), u(second + 6)), (60, 30, 4, 2));
        assert_eq!(m.len(), second + 8 + 4 * 2 * 4);
        // Pixels opaques.
        assert!(m[6 + 8..6 + 8 + 16].chunks(4).all(|p| p[3] == 255));
    }

    #[test]
    fn keyboard_events_keep_modifiers_and_locks() {
        use ironrdp_pdu::input::fast_path::KeyboardFlags as F;
        let image = DecodedImage::new(ironrdp_graphics::image_processing::PixelFormat::RgbA32, 64, 32);
        let mut db = Database::new();
        let key = |code: u16, down: bool| InputOp::Key { code, down };
        let kb = |e: &FastPathInputEvent| match e {
            FastPathInputEvent::KeyboardEvent(f, c) => Some((f.bits(), *c)),
            _ => None,
        };
        // Maj maintenue (répétition) : de simples appuis, jamais de relâchement intermédiaire.
        let ev = input_events(&mut db, vec![key(0x2a, true), key(0x2a, true), key(0x2a, true)], &image);
        assert_eq!(ev.iter().filter_map(kb).collect::<Vec<_>>(), vec![(0, 0x2a); 3]);
        // Touche étendue maintenue : le drapeau « étendu » reste.
        let ev = input_events(&mut db, vec![key(0xe01d, true), key(0xe01d, true)], &image);
        assert_eq!(ev.iter().filter_map(kb).collect::<Vec<_>>(), vec![(F::EXTENDED.bits(), 0x1d); 2]);
        let _ = input_events(&mut db, vec![InputOp::ReleaseAll], &image);
        assert!(!db.is_key_pressed(Scancode::from_u16(0x2a)));
        // Pause : séquence E1 1D 45.
        let ev = input_events(&mut db, vec![InputOp::Pause], &image);
        let e1 = F::EXTENDED1.bits();
        assert_eq!(ev.iter().filter_map(kb).collect::<Vec<_>>(), vec![(e1, 0x1d), (0, 0x45), (e1 | 1, 0x1d), (1, 0x45)]);
        // Verrous : un événement de synchronisation.
        let ev = input_events(&mut db, vec![InputOp::Locks { num: true, caps: false, scroll: false }], &image);
        assert!(matches!(ev[..], [FastPathInputEvent::SyncEvent(f)] if f.bits() == 2));
    }

    /// Hors Windows, l'état des modificateurs vient de la page.
    #[cfg(not(windows))]
    #[test]
    fn click_takes_modifier_state() {
        let image = DecodedImage::new(ironrdp_graphics::image_processing::PixelFormat::RgbA32, 64, 32);
        let mut db = Database::new();
        let click = |ctrl, shift| {
            vec![
                InputOp::Mods { ctrl, shift, alt: false },
                InputOp::Button { button: 0, down: true },
                InputOp::Button { button: 0, down: false },
            ]
        };
        // Ctrl+clic alors que le serveur n'avait pas Ctrl : Ctrl est appuyé avant le clic.
        let ev = input_events(&mut db, click(true, false), &image);
        assert!(matches!(ev[0], FastPathInputEvent::KeyboardEvent(f, 0x1d) if f.is_empty()));
        assert!(matches!(ev[1], FastPathInputEvent::MouseEvent(_)));
        // Ctrl droit déjà appuyé : on le garde, pas de Ctrl gauche en plus.
        let _ = input_events(&mut db, vec![InputOp::ReleaseAll, InputOp::Key { code: 0xe01d, down: true }], &image);
        let ev = input_events(&mut db, click(true, true), &image);
        assert!(matches!(ev[0], FastPathInputEvent::KeyboardEvent(f, 0x2a) if f.is_empty()), "seul Maj est ajouté");
        assert!(db.is_key_pressed(Scancode::from_u16(0xe01d)));
        // Clic sans modificateur : Ctrl et Maj sont relâchés avant.
        let ev = input_events(&mut db, click(false, false), &image);
        assert_eq!(ev.iter().filter(|e| matches!(e, FastPathInputEvent::KeyboardEvent(..))).count(), 2);
        assert!(!db.is_key_pressed(Scancode::from_u16(0xe01d)) && !db.is_key_pressed(Scancode::from_u16(0x2a)));
    }

    /// Nécessite un serveur xrdp local : `cargo test -- --ignored rdp_live`
    #[tokio::test]
    #[ignore]
    async fn rdp_live_connects_and_draws() {
        let (tx, rx) = mpsc::unbounded_channel();
        let (etx, mut erx) = mpsc::unbounded_channel::<String>();
        let p = RdpParams {
            host: "127.0.0.1".into(),
            port: 3389,
            username: "tester".into(),
            password: "Test1234!".into(),
            width: 1024,
            height: 768,
            known_fingerprint: None,
            clipboard: true,
            audio: true,
            drives: false,
            printers: false,
            wallpaper: false,
        };
        let link = test_link_text(etx.clone(), |f| format!("frame {}", f.len()), |t| Some(format!("cursor {t}")));
        spawn(p, link, rx, move |e| {
            let _ = etx.send(match e {
                Event::Connected { width, height, .. } => format!("connected {width}x{height}"),
                Event::ResizeUnsupported { width, height } => format!("resize unsupported {width}x{height}"),
                Event::Closed(r) => format!("closed {r:?}"),
            });
        });
        let first = tokio::time::timeout(Duration::from_secs(20), erx.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(first.starts_with("connected"), "{first}");
        let mut frames = 0;
        let mut cursors = Vec::new();
        while let Ok(Some(e)) = tokio::time::timeout(Duration::from_secs(5), erx.recv()).await {
            if e.starts_with("frame") {
                frames += 1;
            }
            if let Some(c) = e.strip_prefix("cursor ") {
                cursors.push(c.to_string());
            }
            assert!(!e.starts_with("closed"), "{e}");
            if frames > 3 && !cursors.is_empty() {
                break;
            }
        }
        assert!(frames > 0);
        // Le serveur envoie la forme de son pointeur, transmise à l'onglet en image PNG.
        assert!(cursors.iter().any(|c| c.contains("data:image/png;base64,")), "{cursors:?}");
        tx.send(Command::Close).unwrap();
    }

    /// Redimensionnement sans reconnexion (Display Control), contre xrdp 0.10 ou plus
    /// (la 0.9 reçoit la demande mais ne change pas la taille) :
    /// `cargo test -- --ignored rdp_live_resize`
    #[tokio::test]
    #[ignore]
    async fn rdp_live_resize() {
        let (tx, rx) = mpsc::unbounded_channel();
        let (etx, mut erx) = mpsc::unbounded_channel::<(u16, u16, bool, bool)>();
        let p = RdpParams {
            host: "127.0.0.1".into(),
            port: 3389,
            username: "tester".into(),
            password: "Test1234!".into(),
            width: 1024,
            height: 768,
            known_fingerprint: None,
            clipboard: false,
            audio: false,
            drives: false,
            printers: false,
            wallpaper: false,
        };
        // (largeur, hauteur, session fermée, redimensionnement refusé)
        let link = test_link(etx.clone(), |f| (u16::from_le_bytes([f[0], f[1]]), u16::from_le_bytes([f[2], f[3]]), false, false));
        spawn(p, link, rx, move |e| {
            let _ = etx.send(match e {
                Event::Connected { width, height, .. } => (width, height, false, false),
                Event::ResizeUnsupported { width, height } => (width, height, false, true),
                Event::Closed(_) => (0, 0, true, false),
            });
        });
        // Demande faite dès la connexion, avant que le serveur ait ouvert son canal de
        // redimensionnement (fenêtre agrandie pendant la connexion) : elle doit être gardée.
        let first = tokio::time::timeout(Duration::from_secs(20), erx.recv()).await.expect("pas de connexion").unwrap();
        assert!(!first.2, "session fermée");
        tx.send(Command::Resize(1281, 720)).unwrap();
        let mut resized = false;
        while let Ok(Some(e)) = tokio::time::timeout(Duration::from_secs(15), erx.recv()).await {
            assert!(!e.2, "session fermée");
            assert!(!e.3, "le serveur ne redimensionne pas (xrdp >= 0.10 requis)");
            if (e.0, e.1) == (1280, 720) {
                resized = true;
                break;
            }
        }
        assert!(resized, "le bureau n'a pas pris la nouvelle taille");
        tx.send(Command::Close).unwrap();
    }

    // xclip -i reste en vie pour servir la sélection : on ne l'attend pas (timeout 5 le termine).
    #[allow(clippy::zombie_processes)]
    fn remote_clip(args: &[&str], input: Option<&str>) -> String {
        use std::io::Write;
        let mut cmd = std::process::Command::new("timeout");
        cmd.arg("5").arg("xclip").args(args)
            .env("DISPLAY", std::env::var("REMOTE_DISPLAY").unwrap_or(":10".into()))
            .env("XAUTHORITY", "/home/tester/.Xauthority")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        if let Some(i) = input {
            child.stdin.take().unwrap().write_all(i.as_bytes()).unwrap();
            return String::new();
        }
        drop(child.stdin.take());
        String::from_utf8(child.wait_with_output().unwrap().stdout).unwrap()
    }

    /// Presse-papiers dans les deux sens, contre xrdp (DISPLAY=:9 côté client) :
    /// `DISPLAY=:9 cargo test -- --ignored rdp_live_clipboard`
    #[tokio::test]
    #[ignore]
    async fn rdp_live_clipboard() {
        let (tx, rx) = mpsc::unbounded_channel();
        let (etx, mut erx) = mpsc::unbounded_channel::<bool>();
        let p = RdpParams {
            host: "127.0.0.1".into(),
            port: 3389,
            username: "tester".into(),
            password: "Test1234!".into(),
            width: 1024,
            height: 768,
            known_fingerprint: None,
            clipboard: true,
            audio: true,
            drives: false,
            printers: false,
            wallpaper: false,
        };
        let (sink, _frames) = mpsc::unbounded_channel::<()>();
        let link = test_link(sink, |_| ());
        spawn(p, link, rx, move |e| {
            if let Event::Connected { .. } = e {
                let _ = etx.send(true);
            }
        });
        assert!(tokio::time::timeout(Duration::from_secs(20), erx.recv()).await.unwrap().unwrap());
        tokio::time::sleep(Duration::from_secs(4)).await;

        // PC -> serveur
        let mut local = arboard::Clipboard::new().unwrap();
        local.set_text("copie-depuis-le-pc-123").unwrap();
        tokio::time::sleep(Duration::from_secs(3)).await;
        let got = remote_clip(&["-selection", "clipboard", "-o"], None);
        assert_eq!(got, "copie-depuis-le-pc-123");

        // serveur -> PC
        remote_clip(&["-selection", "clipboard", "-i"], Some("copie-depuis-le-serveur-456"));
        tokio::time::sleep(Duration::from_secs(4)).await;
        assert_eq!(local.get_text().unwrap(), "copie-depuis-le-serveur-456");
        tx.send(Command::Close).unwrap();
    }
}
