//! Janelas do app: aparência comum, quem pode chamar comandos, janelas separadas e o que
//! fechar e reabrir a principal fazem.
use tauri::{Manager, WebviewWindowBuilder, Wry};
#[cfg(target_os = "macos")]
pub use mac::*;

// Override de performance aplicado SOMENTE no app nativo (WKWebView).
// O WebKit do macOS renderiza `backdrop-filter: blur()` muito mais caro que o
// Chromium — e a sidebar (.glass-strong) recompõe o blur a cada frame ao
// expandir/recolher, deixando o menu lateral "pesado". Aqui removemos o blur e
// deixamos os painéis opacos. Nada disso vaza pro site web (Vercel), que nunca
// recebe este script nem a classe `tauri`.
//
// Também: a sidebar anima `width` ao expandir/recolher — no WKWebView isso força
// reflow de layout a cada frame e trava a transição. Tiramos `width` da lista
// de propriedades animadas (deixando só `transform`), então a largura troca
// instantânea (snappy) em vez de arrastar 200ms travados.
const PERF_OVERRIDES: &str = r#"
(function () {
  var css =
    "html.glass .glass-strong, html.glass .glass-panel {" +
    "  backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }" +
    "html.glass:not(.light) .glass-strong { background: rgb(22 23 27 / 0.985) !important; }" +
    "html.glass:not(.light) .glass-panel  { background: rgb(22 23 27 / 0.965) !important; }" +
    "html.glass.light .glass-strong { background: rgb(255 255 255 / 0.985) !important; }" +
    "html.glass.light .glass-panel  { background: rgb(255 255 255 / 0.975) !important; }" +
    "aside.fixed.left-0 { transition-property: transform !important; }" +
    // O <main> anima `transition-[margin]` ao expandir/recolher a sidebar — isso
    // reflui o conteúdo inteiro (chat, tabelas) a cada frame, a real causa da
    // lentidão na abertura. Tiramos a transição: a margem troca instantânea.
    "main[class*='transition-[margin'] { transition: none !important; }";
  function inject() {
    if (document.getElementById('tauri-perf-overrides')) return;
    var s = document.createElement('style');
    s.id = 'tauri-perf-overrides';
    s.appendChild(document.createTextNode(css));
    (document.head || document.documentElement).appendChild(s);
  }
  document.documentElement.classList.add('tauri');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inject);
  else inject();
})();
"#;

/// O que toda janela do app tem em comum.
pub fn dressed<'a, M: Manager<Wry>>(builder: WebviewWindowBuilder<'a, Wry, M>) -> WebviewWindowBuilder<'a, Wry, M> {
  let builder = builder
    .initialization_script(PERF_OVERRIDES)
    // Ligado, ele engole todo arrastar e soltar do HTML5 (conversas, Kanban, anexos).
    .disable_drag_drop_handler()
    // Fundo nativo = surface-0 do app: sem isso a barra de status e a área do
    // home indicator ficam brancas no iOS (fora da área da WebView).
    .background_color(tauri::window::Color(11, 12, 14, 255));
  // Without a download handler WKWebView silently cancels <a download href=blob:…>, so app
  // exports save nothing. With one, wry saves to ~/Downloads under the suggested name.
  // iOS has no Downloads folder, so this stays desktop-only.
  #[cfg(desktop)]
  let builder = builder.on_download(|_webview, _event| true);
  builder
}

#[cfg(target_os = "macos")]
mod mac {
  use std::hash::{DefaultHasher, Hash, Hasher};
  use std::ptr::NonNull;
  use std::sync::atomic::{AtomicBool, Ordering};

  use block2::RcBlock;
  use objc2::runtime::AnyObject;
  use objc2_app_kit::NSWindowDidExitFullScreenNotification;
  use objc2_foundation::{NSNotification, NSNotificationCenter};
  use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

  static HIDE_AFTER_FULLSCREEN: AtomicBool = AtomicBool::new(false);

  /// Só as janelas do próprio app chamam comandos. O preview mostra `localhost` e fica de fora.
  pub fn trusted(window: &WebviewWindow) -> Result<(), String> {
    if is_trusted(window.label()) { Ok(()) } else { Err("comando não liberado nesta janela".into()) }
  }

  fn is_trusted(label: &str) -> bool {
    matches!(label, "main" | "quick") || label.starts_with("win-")
  }

  pub fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" { Ok(()) } else { Err("comando não liberado nesta janela".into()) }
  }

  pub fn bring_up(window: &WebviewWindow) -> tauri::Result<()> {
    window.unminimize()?;
    window.show()?;
    window.set_focus()
  }

  pub fn show_main(app: &AppHandle) {
    HIDE_AFTER_FULLSCREEN.store(false, Ordering::Relaxed);
    // Desfaz o "Ocultar" (Cmd+H): janela de app oculto não aparece com show().
    let _ = app.show();
    if let Some(main) = app.get_webview_window("main") {
      let _ = bring_up(&main);
    }
  }

  /// Clique no Dock. Com a principal já na tela, o macOS cuida sozinho da ordem das janelas.
  pub fn reopen(app: &AppHandle) {
    let on_screen = app
      .get_webview_window("main")
      .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
    if !on_screen {
      show_main(app);
    }
  }

  /// Fechar a principal só esconde. Em tela cheia, espera a animação de saída: escondida no meio,
  /// ela deixa um Space preto para trás.
  pub fn hide_main(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main") else { return };
    // A tela solta o microfone: antes, fechar encerrava o app.
    let _ = app.emit_to("main", "main-hidden", ());
    if main.is_fullscreen().unwrap_or(false) {
      HIDE_AFTER_FULLSCREEN.store(true, Ordering::Relaxed);
      let _ = main.set_fullscreen(false);
    } else {
      let _ = main.hide();
    }
  }

  pub fn watch_fullscreen_exit(main: &WebviewWindow) -> tauri::Result<()> {
    let window = main.clone();
    let left = RcBlock::new(move |_: NonNull<NSNotification>| {
      if HIDE_AFTER_FULLSCREEN.swap(false, Ordering::Relaxed) {
        let _ = window.hide();
      }
    });
    unsafe {
      let ns_window = &*(main.ns_window()? as *const AnyObject);
      NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
        Some(NSWindowDidExitFullScreenNotification),
        Some(ns_window),
        None,
        &left,
      );
    }
    Ok(())
  }

  /// Tamanho da janela para `/janela/<tipo>/<id>`; `None` para qualquer outra rota.
  fn window_size(route: &str) -> Option<(f64, f64)> {
    let (kind, id) = route.strip_prefix("/janela/")?.split_once('/')?;
    let valid = (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    match kind {
      "conversa" if valid => Some((760.0, 820.0)),
      "codigo" if valid => Some((1100.0, 800.0)),
      "artifact" if valid => Some((980.0, 820.0)),
      _ => None,
    }
  }

  fn window_label(route: &str) -> String {
    let mut hasher = DefaultHasher::new();
    route.hash(&mut hasher);
    format!("win-{:016x}", hasher.finish())
  }

  #[tauri::command]
  pub async fn open_window(app: AppHandle, window: WebviewWindow, route: String, title: String) -> Result<(), String> {
    trusted(&window)?;
    let (width, height) = window_size(&route).ok_or("Esta tela não abre em janela separada.")?;
    let label = window_label(&route);
    if let Some(open) = app.get_webview_window(&label) {
      return bring_up(&open).map_err(|e| e.to_string());
    }
    let title: String = title.trim().chars().take(80).collect();
    let mut builder = super::dressed(WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(format!("index.html#{route}").into())))
      .title(if title.is_empty() { "Thribus Platform" } else { &title })
      // Sem isto o macOS junta a janela nova como aba da principal em tela cheia.
      .tabbing_identifier("janela")
      .inner_size(width, height)
      .min_inner_size(420.0, 420.0);
    let siblings = app.webview_windows().keys().filter(|l| l.starts_with("win-")).count();
    if let Some(main) = app.get_webview_window("main")
      && let (Ok(corner), Ok(scale)) = (main.outer_position(), main.scale_factor())
    {
      let corner = corner.to_logical::<f64>(scale);
      let step = 36.0 * (siblings % 8 + 1) as f64;
      builder = builder.position(corner.x + step, corner.y + step);
    }
    match (builder.build(), app.get_webview_window(&label)) {
      (Ok(_), _) => Ok(()),
      // Clique duplo: a outra chamada criou a janela no meio do caminho.
      (Err(_), Some(open)) => bring_up(&open).map_err(|e| e.to_string()),
      (Err(e), None) => Err(format!("Não deu pra abrir a janela: {e}")),
    }
  }

  #[tauri::command]
  pub async fn open_in_main(app: AppHandle, window: WebviewWindow, route: String) -> Result<(), String> {
    trusted(&window)?;
    if !route.starts_with('/') || route.starts_with("//") {
      return Err("Endereço inválido.".into());
    }
    show_main(&app);
    app.emit_to("main", "main-route", route).map_err(|e| e.to_string())
  }

  #[cfg(test)]
  mod tests {
    use super::*;

    #[test]
    fn preview_never_calls_commands() {
      assert!(is_trusted("main") && is_trusted("quick") && is_trusted(&window_label("/janela/conversa/1")));
      assert!(!is_trusted("preview") && !is_trusted("") && !is_trusted("main2") && !is_trusted("windows"));
    }

    #[test]
    fn only_window_routes_open_a_window() {
      for ok in ["/janela/conversa/9b2f-1", "/janela/codigo/a_b", "/janela/artifact/3f"] {
        assert!(window_size(ok).is_some(), "{ok}");
      }
      let long = format!("/janela/conversa/{}", "a".repeat(65));
      for bad in [
        "", "/", "/talk", "/janela/", "/janela/conversa", "/janela/conversa/", "/janela/outra/1", "/janela/conversa/1/2",
        "/janela/conversa/..", "/janela/conversa/1?x=1", "/janela/conversa/1#a", "/janela/conversa/%2e", "https://x.com/janela/conversa/1",
        "janela/conversa/1", "/janela/conversa/é", long.as_str(),
      ] {
        assert!(window_size(bad).is_none(), "{bad}");
      }
    }

    #[test]
    fn same_route_same_label() {
      let label = window_label("/janela/conversa/1");
      assert_eq!(label, window_label("/janela/conversa/1"));
      assert_ne!(label, window_label("/janela/conversa/2"));
      assert!(label.len() == 20 && label.starts_with("win-"));
    }
  }
}
