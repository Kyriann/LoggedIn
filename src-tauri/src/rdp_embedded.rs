//! Client RDP intégré (IronRDP) : le bureau distant s'affiche dans l'onglet.
//!
//! Les zones modifiées de l'écran sont envoyées à l'interface sous forme
//! binaire : `[largeur, hauteur, x, y, w, h]` (u16 little-endian) suivis des
//! pixels RGBA de la zone.

use std::time::Duration;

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

/// Sépare `DOMAINE\utilisateur` ou `utilisateur@domaine`.
pub fn split_user(user: &str) -> (String, Option<String>) {
    if let Some((d, u)) = user.split_once('\\') {
        return (u.to_string(), Some(d.to_string()));
    }
    (user.to_string(), None)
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
        enable_audio_playback: false,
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
struct NoNetwork;
impl ironrdp_tokio::NetworkClient for NoNetwork {
    async fn send(
        &mut self,
        _: &ironrdp_connector::sspi::generator::NetworkRequest,
    ) -> ironrdp_connector::ConnectorResult<Vec<u8>> {
        Err(ironrdp_connector::general_err!(
            "Kerberos n'est pas pris en charge"
        ))
    }
}

async fn connect(p: &RdpParams) -> Result<(ConnectionResult, Upgraded, String), String> {
    let addr = format!("{}:{}", p.host, p.port);
    let stream = tokio::time::timeout(Duration::from_secs(15), TcpStream::connect(&addr))
        .await
        .map_err(|_| format!("{addr} ne répond pas."))?
        .map_err(|e| err(&format!("Connexion à {addr} impossible"), e))?;
    let client_addr = stream.local_addr().map_err(|e| err("Adresse locale", e))?;
    let mut framed = TokioFramed::new(stream);
    let mut connector = ClientConnector::new(config(p)?, client_addr);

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
        &mut NoNetwork,
        p.host.as_str().into(),
        key,
        None,
    )
    .await
    .map_err(|e| {
        let s = e.to_string();
        if s.to_lowercase().contains("logon") || s.contains("CredSSP") || s.contains("credssp") {
            format!("Authentification refusée : vérifiez l'utilisateur et le mot de passe ({s}).")
        } else {
            err("Connexion RDP", s)
        }
    })?;
    let result = outcome
        .into_connected()
        .map_err(|e| err("Connexion RDP", e))?;
    Ok((result, framed, fingerprint))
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
    let (result, framed, fingerprint) = connect(p).await?;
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
            },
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
}
