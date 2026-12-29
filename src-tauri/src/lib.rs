use tauri::{WebviewUrl, WebviewWindowBuilder};

#[cfg(target_os = "macos")]
mod automation;
#[cfg(target_os = "macos")]
mod eventkit;
#[cfg(target_os = "macos")]
mod paths;
#[cfg(target_os = "macos")]
mod process;
#[cfg(target_os = "macos")]
mod quick;
#[cfg(target_os = "macos")]
mod settings;
#[cfg(target_os = "macos")]
mod terminal;
#[cfg(target_os = "macos")]
mod tray;
mod windows;

// iOS: o WKWebView mostra uma barra (setas ↑↓ + ✓) acima do teclado em todo
// campo de texto. Num app de chat ela só rouba espaço — trocamos o
// `inputAccessoryView` do WKContentView por um que devolve nil.
#[cfg(target_os = "ios")]
fn hide_keyboard_accessory_bar() {
  use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
  use objc2::{ffi, sel};

  extern "C-unwind" fn no_accessory(_this: *mut AnyObject, _cmd: Sel) -> *mut AnyObject {
    std::ptr::null_mut()
  }

  let Some(cls) = AnyClass::get(c"WKContentView") else { return };
  unsafe {
    let imp: Imp = std::mem::transmute(
      no_accessory as extern "C-unwind" fn(*mut AnyObject, Sel) -> *mut AnyObject,
    );
    ffi::class_replaceMethod(
      cls as *const AnyClass as *mut AnyClass,
      sel!(inputAccessoryView),
      imp,
      c"@@:".as_ptr(),
    );
  }
}

// iOS: Live Activity do modo voz (Dynamic Island). O lado Swift
// (src-tauri/ios/App/VoiceIslandBridge.swift) é achado em runtime pelo nome da
// classe ObjC — sem símbolo extern, o cdylib linka sem ele.
#[cfg(target_os = "ios")]
#[tauri::command]
fn voice_island(action: String, phase: String, label: String, agent: String) {
  use objc2::msg_send;
  use objc2::runtime::{AnyClass, AnyObject};
  use std::ffi::CString;

  let (Some(cls), Some(ns_string)) = (AnyClass::get(c"ThribusVoiceIsland"), AnyClass::get(c"NSString")) else {
    return;
  };
  let ns = |s: &str| -> *mut AnyObject {
    let c = CString::new(s.replace('\0', "")).unwrap_or_default();
    unsafe { msg_send![ns_string, stringWithUTF8String: c.as_ptr()] }
  };
  unsafe {
    let _: () = msg_send![cls, apply: ns(&action), phase: ns(&phase), label: ns(&label), agent: ns(&agent)];
  }
}

// iOS: login da Apple e do Google (src-tauri/ios/App/SignInBridge.swift), achado em runtime
// como a ilha. Texto vazio = a pessoa cancelou.
#[cfg(target_os = "ios")]
#[tauri::command]
async fn native_sign_in(kind: String, url: String) -> Result<String, String> {
  use objc2::msg_send;
  use objc2::runtime::{AnyClass, AnyObject};
  use std::ffi::{CStr, CString};

  let (tx, mut rx) = tauri::async_runtime::channel::<Result<String, String>>(1);
  {
    let (Some(cls), Some(ns_string)) = (AnyClass::get(c"ThribusSignIn"), AnyClass::get(c"NSString")) else {
      return Err("Este app não tem o login nativo.".into());
    };
    let ns = |s: &str| -> *mut AnyObject {
      let c = CString::new(s.replace('\0', "")).unwrap_or_default();
      unsafe { msg_send![ns_string, stringWithUTF8String: c.as_ptr()] }
    };
    let text = |s: *mut AnyObject| -> Option<String> {
      if s.is_null() {
        return None;
      }
      let c: *const std::ffi::c_char = unsafe { msg_send![s, UTF8String] };
      (!c.is_null()).then(|| unsafe { CStr::from_ptr(c) }.to_string_lossy().into_owned())
    };
    let done = block2::RcBlock::new(move |result: *mut AnyObject, error: *mut AnyObject| {
      let _ = tx.try_send(match text(error) {
        Some(e) => Err(e),
        None => Ok(text(result).unwrap_or_default()),
      });
    });
    let _: () = unsafe { msg_send![cls, start: ns(&kind), url: ns(&url), done: &*done] };
  }
  rx.recv().await.unwrap_or_else(|| Err("O login não terminou.".into()))
}

// iOS: modo voz na Dynamic Island = conversa seguindo com o app em segundo
// plano (UIBackgroundModes=audio). Por padrão o WebKit corta o microfone e
// suspende a página quando ela sai da tela; aqui desligamos isso. São SPIs do
// WKPreferences — respondsToSelector/busca por chave protegem se mudarem.
#[cfg(target_os = "ios")]
fn keep_mic_in_background(webview: *mut objc2::runtime::AnyObject) {
  use objc2::runtime::{AnyObject, Bool};
  use objc2::{msg_send, sel};
  if webview.is_null() {
    return;
  }
  unsafe {
    let config: *mut AnyObject = msg_send![webview, configuration];
    if config.is_null() {
      return;
    }
    let prefs: *mut AnyObject = msg_send![config, preferences];
    if prefs.is_null() {
      return;
    }
    let ok: Bool = msg_send![prefs, respondsToSelector: sel!(_setInterruptAudioOnPageVisibilityChangeEnabled:)];
    if ok.as_bool() {
      let _: () = msg_send![prefs, _setInterruptAudioOnPageVisibilityChangeEnabled: Bool::NO];
    }
    // WKInactiveSchedulingPolicyNone (2): não suspende/estrangula a página fora da tela.
    let sched: Bool = msg_send![prefs, respondsToSelector: sel!(setInactiveSchedulingPolicy:)];
    if sched.as_bool() {
      let _: () = msg_send![prefs, setInactiveSchedulingPolicy: 2isize];
    }
    // Ao ir pro fundo, o WebKit tenta pôr o indicador de captura na status bar
    // (SPI da SpringBoard, só o Safari tem o entitlement); a falha ENCERRA o
    // microfone. Desligar esse controle no GPU process mantém a captura viva.
    let (Some(wkp), Some(ns_string)) = (objc2::runtime::AnyClass::get(c"WKPreferences"), objc2::runtime::AnyClass::get(c"NSString")) else {
      return;
    };
    let target: *mut AnyObject = msg_send![ns_string, stringWithUTF8String: c"ManageCaptureStatusBarInGPUProcessEnabled".as_ptr()];
    for list_sel in [sel!(_features), sel!(_internalDebugFeatures), sel!(_experimentalFeatures)] {
      let has: Bool = msg_send![wkp, respondsToSelector: list_sel];
      if !has.as_bool() {
        continue;
      }
      let list: *mut AnyObject = msg_send![wkp, performSelector: list_sel];
      if list.is_null() {
        continue;
      }
      let n: usize = msg_send![list, count];
      for i in 0..n {
        let f: *mut AnyObject = msg_send![list, objectAtIndex: i];
        let key: *mut AnyObject = msg_send![f, key];
        let eq: Bool = msg_send![key, isEqualToString: target];
        if eq.as_bool() {
          let _: () = msg_send![prefs, _setEnabled: Bool::NO, forFeature: f];
        }
      }
    }
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  #[cfg(target_os = "ios")]
  hide_keyboard_accessory_bar();

  let builder = tauri::Builder::default();

  // Abrir no login e reabrir as janelas da sessão anterior podem subir o app duas vezes. Só no app
  // instalado: em desenvolvimento ele fecharia porque o instalado está aberto.
  #[cfg(all(target_os = "macos", not(debug_assertions)))]
  let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
    if !args.iter().any(|a| a == HIDDEN) {
      windows::show_main(app);
    }
  }));

  let builder = builder
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_deep_link::init())
    .plugin(tauri_plugin_process::init())
    .plugin(tauri_plugin_opener::init());

  // Em desenvolvimento ele registraria o binário de debug para abrir com o Mac.
  #[cfg(all(target_os = "macos", not(debug_assertions)))]
  let builder = builder.plugin(tauri_plugin_autostart::Builder::new().arg(HIDDEN).build());

  #[cfg(target_os = "macos")]
  let builder = builder
    .plugin(tauri_plugin_global_shortcut::Builder::new().build())
    .manage(terminal::Shells::default())
    .manage(tray::Tray::default())
    .invoke_handler(tauri::generate_handler![
      automation::create_note,
      automation::list_shortcuts,
      automation::run_shortcut,
      eventkit::get_calendar_events,
      eventkit::create_calendar_event,
      eventkit::list_reminders,
      eventkit::create_reminder,
      eventkit::complete_reminder,
      paths::open_local_path,
      paths::dropped_paths,
      quick::hide_quick,
      quick::set_quick_pinned,
      settings::get_mac_settings,
      settings::set_mac_shortcut,
      settings::pause_mac_shortcut,
      settings::set_mac_autostart,
      settings::set_mac_editor,
      terminal::terminal_open,
      terminal::terminal_write,
      terminal::terminal_resize,
      terminal::terminal_close,
      terminal::open_preview,
      tray::set_tray,
      windows::open_window,
      windows::open_in_main,
    ]);

  #[cfg(target_os = "ios")]
  let builder = builder.invoke_handler(tauri::generate_handler![voice_island, native_sign_in]);

  builder
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // Auto-updater (só desktop) — o check/download/instalação é disparado
      // pelo frontend (ver src/lib/native.ts checkForUpdates).
      #[cfg(desktop)]
      app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;

      #[cfg(target_os = "macos")]
      settings::start(app.handle())?;

      let builder = windows::dressed(WebviewWindowBuilder::new(app, "main", WebviewUrl::default())).title("Thribus Platform");
      // Tamanho de janela só no desktop: no iOS o inner_size vira o frame da
      // WebView (1280×840 num iPhone → layout de desktop cortado). No mobile a
      // WebView ocupa a tela.
      #[cfg(desktop)]
      let builder = builder
        .inner_size(1280.0, 840.0)
        .min_inner_size(960.0, 600.0)
        .resizable(true);
      // Fechada, a janela só se esconde e continua acompanhando as conversas pro menu da barra.
      #[cfg(target_os = "macos")]
      let builder = {
        let hidden = std::env::args().any(|a| a == HIDDEN);
        builder
          .visible(!hidden)
          .focused(!hidden)
          .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
      };
      let _window = builder.build()?;
      #[cfg(target_os = "ios")]
      let _ = _window.with_webview(|wv| keep_mic_in_background(wv.inner() as *mut objc2::runtime::AnyObject));

      #[cfg(target_os = "macos")]
      {
        let app = app.handle();
        windows::watch_fullscreen_exit(&_window)?;
        // Sem um destes dois o app ainda serve: não impede de abrir.
        if let Err(e) = tray::create(app).and_then(|_| quick::create(app)) {
          log::error!("menu da barra ou janela rápida: {e}");
        }
      }

      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|_app, _event| {
      #[cfg(target_os = "macos")]
      on_event(_app, _event);
    });
}

/// Argumento de quando o Mac abre o app no login: sobe sem mostrar a janela.
#[cfg(target_os = "macos")]
const HIDDEN: &str = "--hidden";

#[cfg(target_os = "macos")]
fn on_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
  use tauri::{Manager, RunEvent, WindowEvent};
  match event {
    RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } if label == "main" => {
      api.prevent_close();
      windows::hide_main(app);
    }
    RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } if label == "quick" => {
      api.prevent_close();
      quick::hide(app);
    }
    RunEvent::WindowEvent { label, event: WindowEvent::Focused(false), .. } if label == "quick" => quick::lost_keyboard(app),
    RunEvent::Reopen { .. } => windows::reopen(app),
    // Shell aberto no painel não pode sobreviver ao app.
    RunEvent::Exit => app.state::<terminal::Shells>().close_all(),
    _ => {}
  }
}
