//! Client RDP intégré (IronRDP) : le bureau distant s'affiche dans l'onglet.
//!
//! Les zones modifiées de l'écran sont envoyées à l'interface sous forme
//! binaire : `[largeur, hauteur, x, y, w, h]` (u16 little-endian) suivis des
//! pixels RGBA de la zone.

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
use ironrdp_session::image::DecodedImage;
use ironrdp_session::{ActiveStageBuilder, ActiveStageOutput};
use ironrdp_tokio::{FramedWrite as _, TokioFramed, split_tokio_framed};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio::sync::mpsc;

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
    Frame(Vec<u8>),
    Closed(Option<String>),
}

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
        enable_audio_playback: p.audio,
        enable_audio_capture: false,
        performance_flags: PerformanceFlags::default(),
        license_cache: None,
        timezone_info: TimezoneInfo::default(),
        compression_type: Some(CompressionType::K64),
        enable_server_pointer: false,
        pointer_software_rendering: false,
        multitransport_flags: None,
        support_dyn_vc_gfx_protocol: false,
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
    ironrdp_connector::credssp::KerberosConfig::new(None, computer).ok()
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

/// Taille acceptée par le canal Display Control : largeur paire, de 200 à 8192 pixels.
fn fit_size(width: u16, height: u16) -> (u32, u32) {
    let width = u32::from(width).clamp(200, 8192) & !1;
    let height = u32::from(height).clamp(200, 8192);
    (width, height)
}

fn rect_message(image: &DecodedImage, r: &InclusiveRectangle) -> Vec<u8> {
    let (w, h) = (r.width(), r.height());
    let mut out = Vec::with_capacity(12 + usize::from(w) * usize::from(h) * 4);
    for v in [image.width(), image.height(), r.left, r.top, w, h] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    let stride = image.stride();
    let data = image.data();
    for y in r.top..=r.bottom {
        let start = usize::from(y) * stride + usize::from(r.left) * 4;
        let row = &data[start..start + usize::from(w) * 4];
        for px in row.chunks_exact(4) {
            out.extend_from_slice(&[px[0], px[1], px[2], 255]);
        }
    }
    out
}

fn union(a: Option<InclusiveRectangle>, b: &InclusiveRectangle) -> InclusiveRectangle {
    match a {
        None => b.clone(),
        Some(a) => InclusiveRectangle {
            left: a.left.min(b.left),
            top: a.top.min(b.top),
            right: a.right.max(b.right),
            bottom: a.bottom.max(b.bottom),
        },
    }
}

fn to_operations(ops: Vec<InputOp>, width: u16, height: u16) -> Vec<Operation> {
    ops.into_iter()
        .filter_map(|op| match op {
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
            InputOp::ReleaseAll => None,
        })
        .collect()
}

/// Lance la session dans son propre fil d'exécution (les futures d'IronRDP ne sont pas `Send`).
pub fn spawn(
    p: RdpParams,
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
                Ok(rt) => rt.block_on(run(p, commands, emit)),
                Err(e) => emit(Event::Closed(Some(err("Démarrage", e)))),
            }
        })
        .expect("fil RDP");
}

/// Ouvre la session et la fait tourner jusqu'à sa fermeture.
async fn run(
    p: RdpParams,
    mut commands: mpsc::UnboundedReceiver<Command>,
    emit: impl Fn(Event) + Send + Sync + 'static,
) {
    let reason = session(&p, &mut commands, &emit).await.err();
    emit(Event::Closed(reason));
}

async fn session(
    p: &RdpParams,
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
    let mut dirty: Option<InclusiveRectangle> = None;
    let mut flush = tokio::time::interval(Duration::from_millis(16));
    flush.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    // Le presse-papiers du PC est relu chaque seconde : une copie locale est
    // aussitôt proposée au serveur.
    let mut clip_poll = tokio::time::interval(Duration::from_secs(1));
    clip_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let text_format = [ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)];
    // Les accès aux lecteurs se terminent sur un autre fil : on relève leurs réponses.
    let share_devices = p.drives || p.printers;
    let mut devices_poll = tokio::time::interval(Duration::from_millis(10));
    devices_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        let outputs = tokio::select! {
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
                    let release = ops.iter().any(|o| matches!(o, InputOp::ReleaseAll));
                    let mut events: Vec<FastPathInputEvent> = input.apply(to_operations(ops, image.width(), image.height())).into_iter().collect();
                    if release {
                        events.extend(input.release_all());
                    }
                    stage.process_fastpath_input(&mut image, &events).map_err(|e| err("Entrée", e))?
                }
                Some(Command::Resize(width, height)) => {
                    let (width, height) = fit_size(width, height);
                    if (width, height) == (u32::from(image.width()), u32::from(image.height())) {
                        Vec::new()
                    } else {
                        match stage.encode_resize(width, height, None, None) {
                            Some(Ok(frame)) => vec![ActiveStageOutput::ResponseFrame(frame)],
                            Some(Err(e)) => {
                                log::warn!("Redimensionnement RDP : {e}");
                                Vec::new()
                            }
                            None => {
                                log::info!("Redimensionnement RDP non pris en charge par ce serveur.");
                                Vec::new()
                            }
                        }
                    }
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
            _ = devices_poll.tick(), if share_devices => {
                devices_frames(&mut stage)
                    .map(|f| vec![ActiveStageOutput::ResponseFrame(f)])
                    .unwrap_or_default()
            }
            _ = flush.tick(), if dirty.is_some() => {
                if let Some(r) = dirty.take() {
                    emit(Event::Frame(rect_message(&image, &r)));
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
                ActiveStageOutput::GraphicsUpdate(r) => dirty = Some(union(dirty, &r)),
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
        };
        spawn(p, rx, move |e| {
            let _ = etx.send(match e {
                Event::Connected { width, height, .. } => format!("connected {width}x{height}"),
                Event::Frame(f) => format!("frame {}", f.len()),
                Event::Closed(r) => format!("closed {r:?}"),
            });
        });
        let first = tokio::time::timeout(Duration::from_secs(20), erx.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(first.starts_with("connected"), "{first}");
        let mut frames = 0;
        while let Ok(Some(e)) = tokio::time::timeout(Duration::from_secs(5), erx.recv()).await {
            if e.starts_with("frame") {
                frames += 1;
            }
            assert!(!e.starts_with("closed"), "{e}");
            if frames > 3 {
                break;
            }
        }
        assert!(frames > 0);
        tx.send(Command::Close).unwrap();
    }

    /// Redimensionnement sans reconnexion (Display Control), contre xrdp 0.10 ou plus
    /// (la 0.9 reçoit la demande mais ne change pas la taille) :
    /// `cargo test -- --ignored rdp_live_resize`
    #[tokio::test]
    #[ignore]
    async fn rdp_live_resize() {
        let (tx, rx) = mpsc::unbounded_channel();
        let (etx, mut erx) = mpsc::unbounded_channel::<(u16, u16, bool)>();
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
        };
        spawn(p, rx, move |e| {
            let _ = etx.send(match e {
                Event::Connected { width, height, .. } => (width, height, false),
                Event::Frame(f) => (u16::from_le_bytes([f[0], f[1]]), u16::from_le_bytes([f[2], f[3]]), false),
                Event::Closed(_) => (0, 0, true),
            });
        });
        // Laisse le temps au serveur d'envoyer ses capacités Display Control.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(8);
        while let Ok(Some(e)) = tokio::time::timeout_at(deadline, erx.recv()).await {
            assert!(!e.2, "session fermée");
        }
        tx.send(Command::Resize(1281, 720)).unwrap();
        let mut resized = false;
        while let Ok(Some(e)) = tokio::time::timeout(Duration::from_secs(10), erx.recv()).await {
            assert!(!e.2, "session fermée");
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
        };
        spawn(p, rx, move |e| {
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
