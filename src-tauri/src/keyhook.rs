//! Touche Windows envoyée à la session RDP qui a le focus.
//!
//! Windows traite la touche Windows avant l'application : la page ne peut pas l'empêcher
//! d'ouvrir le menu Démarrer du PC. Comme mstsc, on pose donc un crochet clavier bas niveau
//! qui, seulement quand une session RDP a le focus et que LoggedIn est au premier plan,
//! envoie ces touches au serveur et les retire au PC. Il ne lit ni ne garde aucune autre touche.

use std::sync::Mutex;
use tokio::sync::mpsc::UnboundedSender;

use crate::rdp_embedded::{Command, InputOp};

/// Session RDP qui a le focus clavier, s'il y en a une.
static TARGET: Mutex<Option<UnboundedSender<Command>>> = Mutex::new(None);

/// Désigne (ou retire) la session qui reçoit la touche Windows.
pub fn set_target(target: Option<UnboundedSender<Command>>) {
    #[cfg(windows)]
    if target.is_some() {
        hook::install();
    }
    if let Ok(mut t) = TARGET.lock() {
        *t = target;
    }
}

/// Retire la touche Windows à cette session, si c'est bien elle qui l'a
/// (le focus peut déjà être passé à une autre session).
pub fn release(target: &UnboundedSender<Command>) {
    if let Ok(mut t) = TARGET.lock()
        && t.as_ref().is_some_and(|current| current.same_channel(target))
    {
        *t = None;
    }
}

/// Empêche le menu Démarrer du PC de s'ouvrir quand la touche Windows est relâchée :
/// Windows ne l'ouvre que si aucune autre touche n'a été frappée entre l'appui et le
/// relâchement. On frappe donc une touche « masque » sans effet (0xE8, non attribuée),
/// comme le font les outils de raccourcis. Appelé par la page à l'appui sur la touche
/// Windows, seulement si une session RDP a le focus ; filet de sécurité si le crochet
/// n'a pas pu retirer la touche au PC.
pub fn mask_start_menu() {
    #[cfg(windows)]
    if has_target() {
        hook::send_mask();
    }
}

/// Diagnostic pour le journal, quand une session perd le focus : le crochet a-t-il reçu
/// des touches, et la touche Windows, depuis que la session avait le focus ? Rien d'autre.
pub fn focus_report() -> String {
    #[cfg(windows)]
    {
        hook::report()
    }
    #[cfg(not(windows))]
    {
        String::new()
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn has_target() -> bool {
    TARGET.lock().is_ok_and(|t| t.is_some())
}

/// Envoie une touche à la session ciblée ; `false` si aucune session n'a le focus.
#[cfg_attr(not(windows), allow(dead_code))]
fn forward(code: u16, down: bool) -> bool {
    let Ok(t) = TARGET.lock() else { return false };
    match t.as_ref() {
        // Session fermée entre-temps : la touche revient au PC.
        Some(tx) if !tx.is_closed() => tx.send(Command::Input(vec![InputOp::Key { code, down }])).is_ok(),
        _ => false,
    }
}

#[cfg(windows)]
mod hook {
    use std::sync::Once;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GA_ROOTOWNER, GetAncestor, GetForegroundWindow, GetMessageW,
        GetWindowThreadProcessId, HC_ACTION, HHOOK, KBDLLHOOKSTRUCT, MSG, PM_NOREMOVE, PeekMessageW,
        PostThreadMessageW, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_APP,
        WM_KEYDOWN, WM_SYSKEYDOWN,
    };

    const VK_LWIN: u32 = 0x5B;
    const VK_RWIN: u32 = 0x5C;
    /// Message au fil du crochet : le reposer.
    const WM_REHOOK: u32 = WM_APP + 1;

    static INSTALL: Once = Once::new();
    /// Fil qui porte le crochet (0 tant qu'il n'est pas prêt).
    static THREAD: AtomicU32 = AtomicU32::new(0);
    /// Le crochet a-t-il reçu une touche (n'importe laquelle) depuis sa dernière pose ?
    static SEEN_ANY: AtomicBool = AtomicBool::new(false);
    /// A-t-il vu la touche Windows depuis sa dernière pose ?
    static SEEN_WIN: AtomicBool = AtomicBool::new(false);

    pub fn report() -> String {
        format!(
            " (crochet : touches reçues {}, touche Windows vue {})",
            SEEN_ANY.load(Ordering::Relaxed),
            SEEN_WIN.load(Ordering::Relaxed)
        )
    }

    fn hook() -> Option<HHOOK> {
        // Un crochet global exige le module de l'application, même en bas niveau.
        // SAFETY: module de l'exécutable courant, toujours chargé.
        let module = unsafe { GetModuleHandleW(None) }.ok().map(HINSTANCE::from);
        // SAFETY: crochet bas niveau appelé sur ce fil, qui fait tourner sa boucle.
        match unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(proc), module, 0) } {
            Ok(h) => Some(h),
            Err(e) => {
                log::warn!("Touche Windows : crochet clavier impossible ({e}).");
                None
            }
        }
    }

    /// Pose le crochet une fois, sur un fil qui fait tourner sa boucle de messages.
    /// Ensuite, à chaque session qui prend le focus, le crochet est reposé : Windows
    /// retire sans prévenir un crochet qu'il juge trop lent (veille, PC chargé…).
    pub fn install() {
        SEEN_ANY.store(false, Ordering::Relaxed);
        SEEN_WIN.store(false, Ordering::Relaxed);
        let mut first = false;
        INSTALL.call_once(|| {
            first = true;
            let _ = std::thread::Builder::new().name("touche Windows RDP".into()).spawn(|| {
                // Priorité haute : Windows retire la touche au crochet s'il répond trop tard.
                // SAFETY: pseudo-handle du fil courant.
                unsafe {
                    let _ = windows::Win32::System::Threading::SetThreadPriority(
                        windows::Win32::System::Threading::GetCurrentThread(),
                        windows::Win32::System::Threading::THREAD_PRIORITY_TIME_CRITICAL,
                    );
                }
                let mut msg = MSG::default();
                // Crée la file de messages du fil avant d'annoncer qu'il est prêt.
                // SAFETY: `msg` est une variable locale valide.
                unsafe {
                    let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
                }
                let mut current = hook();
                if current.is_some() {
                    note("Touche Windows : crochet clavier posé.".into());
                }
                // SAFETY: identifiant du fil courant.
                THREAD.store(unsafe { GetCurrentThreadId() }, Ordering::Release);
                // SAFETY: boucle de messages standard, nécessaire aux crochets bas niveau.
                while unsafe { GetMessageW(&mut msg, None, 0, 0) }.as_bool() {
                    if msg.hwnd.is_invalid() && msg.message == WM_REHOOK {
                        if let Some(h) = current.take() {
                            // SAFETY: crochet posé par ce fil.
                            let _ = unsafe { UnhookWindowsHookEx(h) };
                        }
                        current = hook();
                        continue;
                    }
                    unsafe {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
            });
        });
        let thread = THREAD.load(Ordering::Acquire);
        if !first && thread != 0 {
            // SAFETY: simple message posté au fil du crochet.
            let _ = unsafe { PostThreadMessageW(thread, WM_REHOOK, WPARAM(0), LPARAM(0)) };
        }
    }

    pub fn send_mask() {
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY,
        };
        let key = |up: bool| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(0xE8),
                    dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() },
                    ..Default::default()
                },
            },
        };
        let inputs = [key(false), key(true)];
        // SAFETY: tableau local valide ; la taille passée est celle d'un INPUT.
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    }

    /// Journal écrit par un autre fil : le crochet doit répondre vite, sinon Windows
    /// le retire sans prévenir (LowLevelHooksTimeout).
    fn note(line: String) {
        static LOGGER: std::sync::OnceLock<std::sync::mpsc::Sender<String>> = std::sync::OnceLock::new();
        let tx = LOGGER.get_or_init(|| {
            let (tx, rx) = std::sync::mpsc::channel::<String>();
            let _ = std::thread::Builder::new().name("journal touche Windows".into()).spawn(move || {
                for line in rx {
                    log::info!("{line}");
                }
            });
            tx
        });
        let _ = tx.send(line);
    }

    /// LoggedIn est-il l'application au premier plan ? On remonte à la fenêtre
    /// principale : la page (WebView2) tourne dans d'autres processus.
    fn foreground_is_ours() -> bool {
        let mut pid = 0u32;
        // SAFETY: appels sans effet de bord ; `pid` est une variable locale valide.
        unsafe {
            let fg = GetForegroundWindow();
            let root = GetAncestor(fg, GA_ROOTOWNER);
            let win = if root.is_invalid() { fg } else { root };
            GetWindowThreadProcessId(win, Some(&mut pid));
            pid == GetCurrentProcessId()
        }
    }

    unsafe extern "system" fn proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code == HC_ACTION as i32 {
            // SAFETY: pour WH_KEYBOARD_LL, lparam pointe sur un KBDLLHOOKSTRUCT valide.
            let info = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
            // Diagnostic : prouve, après chaque pose, que Windows appelle bien le crochet,
            // avec son retard (un crochet trop lent est ignoré par Windows).
            if !SEEN_ANY.swap(true, Ordering::Relaxed) {
                // SAFETY: appel sans paramètre.
                let late = unsafe { windows::Win32::System::SystemInformation::GetTickCount() }.wrapping_sub(info.time);
                note(format!("Touche Windows : le crochet reçoit le clavier (retard {late} ms)."));
            }
            let scancode = match info.vkCode {
                VK_LWIN => Some(0xe05b),
                VK_RWIN => Some(0xe05c),
                _ => None,
            };
            // Touches injectées (dont notre relâchement local de la touche Windows) : laissées au PC.
            let injected = info.flags.0 & 0x10 != 0;
            if let Some(scancode) = scancode.filter(|_| !injected) {
                SEEN_WIN.store(true, Ordering::Relaxed);
                let down = matches!(wparam.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
                let target = super::has_target();
                // Session RDP active : la touche lui va dès que LoggedIn est au premier plan.
                let ours = target && foreground_is_ours();
                let forwarded = ours && super::forward(scancode, down);
                // Diagnostic, seulement quand une session RDP a le focus : l'état, jamais d'autre touche.
                if down && target {
                    note(format!(
                        "Touche Windows : session RDP active {target}, LoggedIn au premier plan {ours}, envoyée à la session {forwarded}."
                    ));
                }
                if forwarded {
                    // Touche gardée pour la session : le PC ne la voit pas.
                    return LRESULT(1);
                }
            }
        }
        // SAFETY: transmet l'événement aux crochets suivants, comme l'exige Windows.
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }
}
