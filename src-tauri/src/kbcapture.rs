//! Clavier des sessions RDP sous Windows : une petite fenêtre native prend le focus clavier.
//!
//! Tant que la page (WebView2, donc Chromium) a le focus, Windows ne transmet plus les
//! touches aux crochets clavier bas niveau : la touche Windows partait alors au PC avant que
//! LoggedIn puisse la retirer. Le contrôle RDP de mRemoteNG est une fenêtre native ; on fait
//! de même : un clic dans une session donne le focus clavier à une fenêtre native invisible,
//! enfant de la fenêtre de LoggedIn. Elle envoie les touches (codes physiques, comme mstsc)
//! à la session, et le crochet de la touche Windows refonctionne. Un clic ailleurs dans la
//! page lui reprend le focus : les touches appuyées sont alors relâchées sur le serveur.
//! Rien n'est journalisé des touches, sauf la touche Windows (oui ou non).

#[cfg(windows)]
pub use imp::capture;

/// Retire le clavier à la session (`only` : seulement si c'est elle ; `None` : à toutes)
/// et le rend à la page. Appelé au verrouillage du coffre et à la fermeture d'une session :
/// le mot de passe maître tapé ensuite ne doit jamais partir vers un serveur.
pub fn reset(app: &tauri::AppHandle, only: Option<tokio::sync::mpsc::UnboundedSender<crate::rdp_embedded::Command>>) {
    #[cfg(windows)]
    {
        let _ = app.run_on_main_thread(move || imp::reset(only));
    }
    #[cfg(not(windows))]
    {
        let _ = (app, only);
    }
}

#[cfg(windows)]
mod imp {
    use std::cell::RefCell;
    use std::collections::HashSet;
    use std::time::{Duration, Instant};

    use tauri::Emitter;
    use tokio::sync::mpsc::UnboundedSender;
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, SendInput,
        SetFocus, VIRTUAL_KEY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DLGC_WANTALLKEYS, DefWindowProcW, DestroyWindow, GetMessageExtraInfo, GetParent, IsWindow, RegisterClassW, WINDOW_EX_STYLE,
        WM_CHAR, WM_DEADCHAR, WM_GETDLGCODE, WM_KEYDOWN, WM_KEYUP, WM_KILLFOCUS, WM_NCDESTROY, WM_SETFOCUS,
        WM_SYSCHAR, WM_SYSDEADCHAR, WM_SYSKEYDOWN, WM_SYSKEYUP, WNDCLASSW, WS_CHILD, WS_VISIBLE,
    };
    use windows::core::w;

    use crate::rdp_embedded::{Command, InputOp};

    const VK_LWIN: usize = 0x5B;
    const VK_RWIN: usize = 0x5C;
    /// Marque nos propres frappes injectées, pour ne pas les renvoyer à la session.
    const MARK: usize = 0x4C47_4B42;

    /// La touche Windows vient d'être appuyée et part à la session : on la relâche aussitôt
    /// côté PC (précédée d'une touche sans effet). Windows ne la voit donc plus enfoncée :
    /// pas de menu Démarrer local, et Win+R, Win+E… arrivent ici comme R, E…, puis partent à
    /// la session, où la touche Windows est toujours enfoncée.
    fn release_win_locally(vk: usize) {
        let key = |vk: u16, flags: KEYBD_EVENT_FLAGS| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), dwFlags: flags, dwExtraInfo: MARK, ..Default::default() },
            },
        };
        let inputs = [
            key(0xE8, KEYBD_EVENT_FLAGS(0)),
            key(0xE8, KEYEVENTF_KEYUP),
            key(vk as u16, KEYEVENTF_KEYUP | KEYEVENTF_EXTENDEDKEY),
        ];
        // SAFETY: tableau local valide ; la taille passée est celle d'un INPUT.
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    }

    struct State {
        hwnd: HWND,
        /// Session qui reçoit le clavier.
        tx: Option<UnboundedSender<Command>>,
        /// Touches appuyées, à relâcher sur le serveur si le focus part.
        down: HashSet<u16>,
        /// Pour signaler l'activité au clavier (verrouillage automatique du coffre).
        app: tauri::AppHandle,
        last_activity: Option<Instant>,
    }

    thread_local! {
        // Fil principal de l'interface : la fenêtre et sa procédure y vivent.
        static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
    }

    /// Donne le clavier à la session `tx` (appelé sur le fil principal, `parent` étant la
    /// fenêtre de LoggedIn).
    pub fn capture(app: tauri::AppHandle, parent: isize, tx: UnboundedSender<Command>) {
        let parent = HWND(parent as *mut _);
        let hwnd = STATE.with_borrow_mut(|state| {
            // SAFETY: simples lectures d'état de fenêtres.
            let reusable = state
                .as_ref()
                .is_some_and(|s| unsafe { IsWindow(Some(s.hwnd)).as_bool() && GetParent(s.hwnd).is_ok_and(|p| p == parent) });
            if !reusable {
                let hwnd = create(parent)?;
                *state = Some(State { hwnd, tx: None, down: HashSet::new(), app, last_activity: None });
            }
            let s = state.as_mut()?;
            if !s.tx.as_ref().is_some_and(|t| t.same_channel(&tx)) {
                release_keys(s);
                s.tx = Some(tx);
            }
            Some(s.hwnd)
        });
        if let Some(hwnd) = hwnd {
            // SAFETY: fenêtre de ce fil, encore valide.
            unsafe {
                let _ = SetFocus(Some(hwnd));
            }
        }
    }

    pub fn reset(only: Option<UnboundedSender<Command>>) {
        let target = STATE.with_borrow_mut(|state| {
            let s = state.as_mut()?;
            if let Some(only) = &only
                && !s.tx.as_ref().is_some_and(|t| t.same_channel(only))
            {
                return None;
            }
            release_keys(s);
            if let Some(tx) = s.tx.take() {
                crate::keyhook::release(&tx);
            }
            Some(s.hwnd)
        });
        if let Some(hwnd) = target {
            // SAFETY: fenêtre de ce fil ; sa destruction rend le focus clavier à la fenêtre
            // principale, qui le passe à la page.
            unsafe {
                let parent = GetParent(hwnd).ok();
                let _ = DestroyWindow(hwnd);
                if let Some(parent) = parent {
                    let _ = SetFocus(Some(parent));
                }
            }
        }
    }

    fn create(parent: HWND) -> Option<HWND> {
        static REGISTER: std::sync::Once = std::sync::Once::new();
        // SAFETY: module de l'exécutable courant, toujours chargé.
        let module = unsafe { GetModuleHandleW(None) }.ok().map(HINSTANCE::from)?;
        REGISTER.call_once(|| {
            let class = WNDCLASSW {
                lpfnWndProc: Some(proc),
                hInstance: module,
                lpszClassName: w!("LoggedInClavierRDP"),
                ..Default::default()
            };
            // SAFETY: structure valide, nom de classe statique.
            unsafe { RegisterClassW(&class) };
        });
        // Fenêtre de taille nulle : invisible, elle ne gêne pas la souris de la page.
        // SAFETY: classe enregistrée ci-dessus, parent valide fourni par Tauri.
        match unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("LoggedInClavierRDP"),
                None,
                WS_CHILD | WS_VISIBLE,
                0,
                0,
                0,
                0,
                Some(parent),
                None,
                Some(module),
                None,
            )
        } {
            Ok(hwnd) => {
                log::info!("Clavier RDP : fenêtre native créée.");
                Some(hwnd)
            }
            Err(e) => {
                log::warn!("Clavier RDP : fenêtre native impossible ({e}).");
                None
            }
        }
    }

    /// Relâche sur le serveur les touches encore appuyées.
    fn release_keys(s: &mut State) {
        if let Some(tx) = &s.tx
            && !s.down.is_empty()
        {
            let ops = s.down.drain().map(|code| InputOp::Key { code, down: false }).collect();
            let _ = tx.send(Command::Input(ops));
        }
        s.down.clear();
    }

    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_SETFOCUS => {
                let tx = STATE.with_borrow(|s| s.as_ref().and_then(|s| s.tx.clone()));
                if tx.is_some() {
                    crate::keyhook::set_target(tx);
                    log::info!("Clavier RDP : session au premier plan, touche Windows réservée à la session.");
                }
                LRESULT(0)
            }
            WM_KILLFOCUS => {
                STATE.with_borrow_mut(|s| {
                    if let Some(s) = s.as_mut() {
                        release_keys(s);
                        if let Some(tx) = &s.tx {
                            crate::keyhook::release(tx);
                        }
                    }
                });
                log::info!("Clavier RDP : session en arrière-plan, touche Windows rendue au PC{}.", crate::keyhook::focus_report());
                LRESULT(0)
            }
            // Toutes les touches vont à la session, y compris Tab, Échap et les flèches.
            WM_GETDLGCODE => LRESULT(DLGC_WANTALLKEYS as isize),
            WM_KEYDOWN | WM_SYSKEYDOWN | WM_KEYUP | WM_SYSKEYUP => {
                // Nos propres frappes injectées (relâchement local de la touche Windows) :
                // elles ne concernent que le PC.
                // SAFETY: appel sans paramètre, sur le fil qui traite le message.
                if unsafe { GetMessageExtraInfo() }.0 as usize == MARK {
                    return LRESULT(0);
                }
                let down = matches!(msg, WM_KEYDOWN | WM_SYSKEYDOWN);
                // Code physique (scancode) et bit « touche étendue » fournis par Windows.
                let scan = ((lparam.0 >> 16) & 0xFF) as u16;
                let extended = (lparam.0 >> 24) & 1 == 1;
                let code = if extended { 0xE000 | scan } else { scan };
                let win_down = (wparam.0 == VK_LWIN || wparam.0 == VK_RWIN) && down;
                if scan != 0 {
                    STATE.with_borrow_mut(|s| {
                        if let Some(s) = s.as_mut()
                            && let Some(tx) = &s.tx
                        {
                            if down {
                                // Activité au clavier : signalée à la page au plus toutes les 5 s.
                                if s.last_activity.is_none_or(|t| t.elapsed() > Duration::from_secs(5)) {
                                    s.last_activity = Some(Instant::now());
                                    let _ = s.app.emit("rdp-activity", ());
                                }
                                s.down.insert(code);
                            } else {
                                s.down.remove(&code);
                            }
                            if tx.send(Command::Input(vec![InputOp::Key { code, down }])).is_err() {
                                // Session fermée : plus personne à qui envoyer.
                                s.tx = None;
                                s.down.clear();
                            }
                        }
                    });
                }
                if win_down {
                    // Envoyée à la session ci-dessus ; côté PC, on la relâche tout de suite.
                    release_win_locally(wparam.0);
                    // Journal au premier appui seulement (bit 30 : touche déjà enfoncée).
                    if (lparam.0 >> 30) & 1 == 0 {
                        log::info!("Clavier RDP : touche Windows envoyée à la session et relâchée côté PC.");
                    }
                }
                // Rien ne part au PC : ni menu système (Alt, F10), ni Alt+F4 sur LoggedIn.
                LRESULT(0)
            }
            // Les caractères sont déjà partis sous forme de touches physiques.
            WM_CHAR | WM_SYSCHAR | WM_DEADCHAR | WM_SYSDEADCHAR => LRESULT(0),
            WM_NCDESTROY => {
                STATE.with_borrow_mut(|s| {
                    if s.as_ref().is_some_and(|st| st.hwnd == hwnd) {
                        *s = None;
                    }
                });
                // SAFETY: traitement par défaut de la destruction.
                unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
            }
            // SAFETY: traitement par défaut des autres messages.
            _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
        }
    }
}
