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
    use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId, HC_ACTION,
        KBDLLHOOKSTRUCT, MSG, SetWindowsHookExW, TranslateMessage, WH_KEYBOARD_LL, WM_KEYDOWN, WM_SYSKEYDOWN,
    };

    const VK_LWIN: u32 = 0x5B;
    const VK_RWIN: u32 = 0x5C;

    static INSTALL: Once = Once::new();

    /// Pose le crochet une fois, sur un fil qui fait tourner sa boucle de messages.
    pub fn install() {
        INSTALL.call_once(|| {
            let _ = std::thread::Builder::new().name("touche Windows RDP".into()).spawn(|| {
                // Un crochet global exige le module de l'application, même en bas niveau.
                // SAFETY: module de l'exécutable courant, toujours chargé.
                let module = unsafe { GetModuleHandleW(None) }.ok().map(HINSTANCE::from);
                // SAFETY: crochet bas niveau appelé sur ce fil, qui fait tourner sa boucle.
                match unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(proc), module, 0) } {
                    Ok(_) => note("Touche Windows : crochet clavier posé.".into()),
                    Err(e) => {
                        log::warn!("Touche Windows : crochet clavier impossible ({e}).");
                        return;
                    }
                }
                let mut msg = MSG::default();
                // SAFETY: boucle de messages standard, nécessaire aux crochets bas niveau.
                while unsafe { GetMessageW(&mut msg, None, 0, 0) }.as_bool() {
                    unsafe {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
            });
        });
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

    /// LoggedIn est-il l'application au premier plan ?
    fn foreground_is_ours() -> bool {
        let mut pid = 0u32;
        // SAFETY: appels sans effet de bord ; `pid` est une variable locale valide.
        unsafe {
            GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
            pid == GetCurrentProcessId()
        }
    }

    unsafe extern "system" fn proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code == HC_ACTION as i32 {
            // Diagnostic : prouve une fois que Windows appelle bien le crochet.
            static FIRST: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
            if FIRST.swap(false, std::sync::atomic::Ordering::Relaxed) {
                note("Touche Windows : le crochet reçoit le clavier.".into());
            }
            // SAFETY: pour WH_KEYBOARD_LL, lparam pointe sur un KBDLLHOOKSTRUCT valide.
            let info = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
            let scancode = match info.vkCode {
                VK_LWIN => Some(0xe05b),
                VK_RWIN => Some(0xe05c),
                _ => None,
            };
            if let Some(scancode) = scancode {
                let down = matches!(wparam.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
                let ours = foreground_is_ours();
                let forwarded = ours && super::forward(scancode, down);
                let target = super::has_target();
                // Diagnostic, seulement quand LoggedIn est concerné : l'état, jamais d'autre touche.
                if down && (ours || target) {
                    note(format!(
                        "Touche Windows : LoggedIn au premier plan {ours}, session RDP active {target}, envoyée à la session {forwarded}."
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
