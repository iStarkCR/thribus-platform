//! Janela rápida: um NSPanel que aparece por cima de tudo, inclusive de app em tela cheia, sem
//! ativar este app. Por isso, ao esconder, o teclado volta sozinho para o app de antes.
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, NSObjectProtocol, Sel};
use objc2::{ClassType, MainThreadMarker, msg_send, sel};
use objc2_app_kit::{
  NSColor, NSEvent, NSPanel, NSScreen, NSStatusWindowLevel, NSWindowCollectionBehavior, NSWindowStyleMask,
};
use objc2_foundation::{NSPoint, NSRect};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::windows::{dressed, trusted};

const WIDTH: f64 = 680.0;
const HEIGHT: f64 = 420.0;
const RADIUS: f64 = 16.0;

/// Ligado durante a voz: a janela continua na tela mesmo sem o teclado.
static PINNED: AtomicBool = AtomicBool::new(false);

extern "C-unwind" fn yes(_: &AnyObject, _: Sel) -> Bool {
  Bool::YES
}
extern "C-unwind" fn no(_: &AnyObject, _: Sel) -> Bool {
  Bool::NO
}

fn panel_class() -> &'static AnyClass {
  static CLASS: OnceLock<&'static AnyClass> = OnceLock::new();
  CLASS.get_or_init(|| {
    let mut class = ClassBuilder::new(c"ThribusQuickPanel", NSPanel::class()).expect("classe registrada uma vez só");
    // O tao procura este campo pelo nome na classe original (TaoWindow).
    class.add_ivar::<Bool>(c"focusable");
    unsafe {
      class.add_method(sel!(canBecomeKeyWindow), yes as extern "C-unwind" fn(_, _) -> _);
      class.add_method(sel!(canBecomeMainWindow), no as extern "C-unwind" fn(_, _) -> _);
    }
    class.register()
  })
}

/// Troca a classe da janela já criada. Depois disso ela nunca pode ser destruída (o processo
/// aborta): só escondida.
fn into_panel(window: &WebviewWindow) -> tauri::Result<()> {
  let object = window.ns_window()? as *mut AnyObject;
  unsafe {
    AnyObject::set_class(&*object, panel_class());
    let panel = &*(object as *const NSPanel);
    panel.setStyleMask(panel.styleMask() | NSWindowStyleMask::NonactivatingPanel);
    // O AppKit só lê NonactivatingPanel na criação; sem este aviso, clicar no painel ativa o app.
    let prevents_activation = sel!(_setPreventsActivation:);
    if panel.respondsToSelector(prevents_activation) {
      let _: () = msg_send![panel, _setPreventsActivation: true];
    }
    panel.setCollectionBehavior(
      NSWindowCollectionBehavior::CanJoinAllSpaces
        | NSWindowCollectionBehavior::FullScreenAuxiliary
        | NSWindowCollectionBehavior::Stationary,
    );
    panel.setLevel(NSStatusWindowLevel);
    panel.setHidesOnDeactivate(false);
    // Com o app oculto (Cmd+H) o atalho ainda precisa mostrar o painel.
    panel.setCanHide(false);
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    if let Some(view) = panel.contentView() {
      view.setWantsLayer(true);
      if let Some(layer) = view.layer() {
        layer.setCornerRadius(RADIUS);
        layer.setMasksToBounds(true);
      }
    }
    panel.setHasShadow(true);
    panel.invalidateShadow();
  }
  window.set_focusable(true)
}

pub fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
  let window = dressed(WebviewWindowBuilder::new(app, "quick", WebviewUrl::App("index.html#/rapido".into())))
    .title("Bukowiski")
    .visible(false)
    .focused(false)
    .decorations(false)
    .resizable(false)
    .accept_first_mouse(true)
    .inner_size(WIDTH, HEIGHT)
    .background_throttling(BackgroundThrottlingPolicy::Disabled)
    .build()?;
  into_panel(&window)?;
  Ok(window)
}

fn contains(frame: NSRect, point: NSPoint) -> bool {
  (frame.origin.x..=frame.origin.x + frame.size.width).contains(&point.x)
    && (frame.origin.y..=frame.origin.y + frame.size.height).contains(&point.y)
}

/// Canto superior esquerdo (o eixo y do macOS sobe): centro do painel a um terço da altura útil.
fn top_left(area: NSRect) -> NSPoint {
  let gap = (area.size.height / 3.0 - HEIGHT / 2.0).max(24.0);
  NSPoint::new(area.origin.x + (area.size.width - WIDTH) / 2.0, area.origin.y + area.size.height - gap)
}

fn place(window: &WebviewWindow) -> tauri::Result<()> {
  let Some(mtm) = MainThreadMarker::new() else { return Ok(()) };
  let mouse = NSEvent::mouseLocation();
  let screens = NSScreen::screens(mtm);
  if let Some(screen) = screens.iter().find(|s| contains(s.frame(), mouse)).or_else(|| screens.firstObject()) {
    let panel = unsafe { &*(window.ns_window()? as *const NSPanel) };
    panel.setFrameTopLeftPoint(top_left(screen.visibleFrame()));
  }
  Ok(())
}

fn window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
  match app.get_webview_window("quick") {
    Some(window) => Ok(window),
    None => create(app),
  }
}

pub fn show(app: &AppHandle) {
  let handle = app.clone();
  let _ = app.run_on_main_thread(move || {
    // Só show(): set_focus() ativaria o app e trocaria o Space do usuário.
    let shown = window(&handle).and_then(|w| {
      place(&w)?;
      w.show()
    });
    match shown {
      Ok(()) => drop(handle.emit("quick-shown", ())),
      Err(e) => log::error!("janela rápida: {e}"),
    }
  });
}

pub fn hide(app: &AppHandle) {
  if let Some(window) = app.get_webview_window("quick") {
    let _ = window.hide();
  }
}

pub fn toggle(app: &AppHandle) {
  let in_use = app
    .get_webview_window("quick")
    .is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
  if in_use { hide(app) } else { show(app) }
}

pub fn lost_keyboard(app: &AppHandle) {
  if !PINNED.load(Ordering::Relaxed) {
    hide(app);
  }
}

#[tauri::command]
pub async fn hide_quick(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
  trusted(&window)?;
  hide(&app);
  Ok(())
}

#[tauri::command]
pub async fn set_quick_pinned(app: AppHandle, window: WebviewWindow, pinned: bool) -> Result<(), String> {
  trusted(&window)?;
  PINNED.store(pinned, Ordering::Relaxed);
  // A principal para de escutar a palavra de ativação enquanto a voz está aqui.
  app.emit_to("main", "quick-pinned", pinned).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
  use super::*;
  use objc2_foundation::NSSize;

  fn rect(x: f64, y: f64, w: f64, h: f64) -> NSRect {
    NSRect::new(NSPoint::new(x, y), NSSize::new(w, h))
  }

  #[test]
  fn sits_centered_in_the_upper_third() {
    let spot = top_left(rect(0.0, 80.0, 1720.0, 1050.0));
    assert_eq!((spot.x, spot.y), (520.0, 80.0 + 1050.0 - 140.0));
    // Monitor à esquerda e tela baixa: nunca encosta no topo.
    let small = top_left(rect(-1280.0, 0.0, 1280.0, 600.0));
    assert_eq!((small.x, small.y), (-980.0, 576.0));
  }

  #[test]
  fn finds_the_screen_under_the_mouse() {
    let left = rect(-1280.0, 0.0, 1280.0, 800.0);
    assert!(contains(left, NSPoint::new(-1.0, 800.0)));
    assert!(!contains(left, NSPoint::new(1.0, 10.0)));
  }
}
