//! Menu na barra do macOS. A janela principal sabe o que está rodando e manda por `set_tray`;
//! os cliques voltam para ela no evento `tray-action`.
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, Wry};

use crate::settings::Settings;
use crate::{quick, windows};

const TITLE_MAX: usize = 44;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
  Chat,
  Demand,
}

#[derive(Clone, Deserialize, PartialEq)]
pub struct TrayItem {
  id: String,
  title: String,
  kind: Kind,
}

#[derive(Clone, Default, Deserialize, PartialEq)]
pub struct TrayState {
  running: Vec<TrayItem>,
  questions: Vec<TrayItem>,
}

#[derive(Default)]
pub struct Tray(Mutex<TrayState>);

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "action", rename_all = "snake_case")]
enum TrayAction {
  Open { id: String, kind: Kind },
  Stop { id: String, kind: Kind },
  StopAll,
}

#[derive(Debug, PartialEq)]
enum Click {
  Quick,
  Main,
  Quit,
  Action(TrayAction),
}

fn click(menu_id: &str) -> Option<Click> {
  match menu_id {
    "quick" => return Some(Click::Quick),
    "main" => return Some(Click::Main),
    "quit" => return Some(Click::Quit),
    "stop_all" => return Some(Click::Action(TrayAction::StopAll)),
    _ => {}
  }
  let mut parts = menu_id.splitn(3, ':');
  let verb = parts.next()?;
  let kind = match parts.next()? {
    "chat" => Kind::Chat,
    "demand" => Kind::Demand,
    _ => return None,
  };
  let id = parts.next()?.to_string();
  match verb {
    "open" => Some(Click::Action(TrayAction::Open { id, kind })),
    "stop" => Some(Click::Action(TrayAction::Stop { id, kind })),
    _ => None,
  }
}

fn menu_id(verb: &str, item: &TrayItem) -> String {
  let kind = match item.kind {
    Kind::Chat => "chat",
    Kind::Demand => "demand",
  };
  format!("{verb}:{kind}:{}", item.id)
}

/// Uma linha curta. O menu trata `&` como marca de atalho, então ele vai dobrado.
fn line(title: &str) -> String {
  let flat = title.split_whitespace().collect::<Vec<_>>().join(" ");
  let short = match flat.char_indices().nth(TITLE_MAX) {
    Some((cut, _)) => format!("{}…", flat[..cut].trim_end()),
    None if flat.is_empty() => "Sem título".into(),
    None => flat,
  };
  short.replace('&', "&&")
}

fn count_title(running: usize) -> Option<String> {
  (running > 0).then(|| running.to_string())
}

fn build(app: &AppHandle, state: &TrayState, shortcut: Option<&str>) -> tauri::Result<Menu<Wry>> {
  let menu = Menu::new(app)?;
  let item = |id: &str, text: &str, enabled: bool, key: Option<&str>| MenuItem::with_id(app, id, text, enabled, key);
  if !state.questions.is_empty() {
    menu.append(&item("questions", "Esperando você", false, None)?)?;
    for question in &state.questions {
      menu.append(&item(&menu_id("open", question), &line(&question.title), true, None)?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
  }
  if !state.running.is_empty() {
    menu.append(&item("running", "Em andamento", false, None)?)?;
    for running in &state.running {
      let open = item(&menu_id("open", running), "Abrir", true, None)?;
      let stop = item(&menu_id("stop", running), "Parar", true, None)?;
      menu.append(&Submenu::with_items(app, line(&running.title), true, &[&open, &stop])?)?;
    }
    if state.running.len() > 1 {
      menu.append(&item("stop_all", "Parar tudo", true, None)?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
  }
  menu.append(&item("quick", "Chamar o Bukowiski", true, shortcut)?)?;
  menu.append(&item("main", "Abrir Thribus Platform", true, None)?)?;
  menu.append(&PredefinedMenuItem::separator(app)?)?;
  menu.append(&item("quit", "Sair", true, None)?)?;
  Ok(menu)
}

fn on_click(app: &AppHandle, id: &str) {
  match click(id) {
    Some(Click::Quick) => quick::show(app),
    Some(Click::Main) => windows::show_main(app),
    Some(Click::Quit) => app.exit(0),
    Some(Click::Action(action)) => {
      if matches!(action, TrayAction::Open { .. }) {
        windows::show_main(app);
      }
      let _ = app.emit_to("main", "tray-action", action);
    }
    None => {}
  }
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
  let menu = build(app, &TrayState::default(), app.state::<Settings>().get().shortcut.as_deref())?;
  TrayIconBuilder::with_id("tray")
    .icon(tauri::include_image!("./icons/tray.png"))
    .icon_as_template(true)
    .tooltip("Thribus Platform")
    .menu(&menu)
    .on_menu_event(|app, event| on_click(app, event.id().as_ref()))
    .build(app)
    .map(|_| ())
}

pub fn refresh(app: &AppHandle) {
  let handle = app.clone();
  let _ = app.run_on_main_thread(move || {
    let state = handle.state::<Tray>().0.lock().unwrap().clone();
    let shortcut = handle.state::<Settings>().get().shortcut;
    let Some(tray) = handle.tray_by_id("tray") else { return };
    let updated = build(&handle, &state, shortcut.as_deref())
      .and_then(|menu| tray.set_menu(Some(menu)))
      .and_then(|_| tray.set_title(count_title(state.running.len())));
    if let Err(e) = updated {
      log::error!("menu da barra: {e}");
    }
  });
}

#[tauri::command]
pub async fn set_tray(app: AppHandle, window: WebviewWindow, tray: State<'_, Tray>, state: TrayState) -> Result<(), String> {
  windows::main_only(&window)?;
  {
    let mut current = tray.0.lock().unwrap();
    if *current == state {
      return Ok(());
    }
    *current = state;
  }
  refresh(&app);
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn titles_fit_one_line() {
    assert_eq!(line("  Relatório \n da   Loja "), "Relatório da Loja");
    assert_eq!(line("P&D"), "P&&D");
    assert_eq!(line(" "), "Sem título");
    let long = line(&"ação ".repeat(20));
    assert!(long.ends_with('…') && long.chars().count() <= TITLE_MAX + 1);
    assert_eq!(line(&"é".repeat(TITLE_MAX)).chars().count(), TITLE_MAX);
  }

  #[test]
  fn clicks_carry_what_was_clicked() {
    let item = TrayItem { id: "a:b".into(), title: "x".into(), kind: Kind::Demand };
    let stop = TrayAction::Stop { id: "a:b".into(), kind: Kind::Demand };
    assert_eq!(click(&menu_id("stop", &item)), Some(Click::Action(stop.clone())));
    assert_eq!(serde_json::to_value(stop).unwrap(), serde_json::json!({ "action": "stop", "id": "a:b", "kind": "demand" }));
    assert_eq!(serde_json::to_value(TrayAction::StopAll).unwrap(), serde_json::json!({ "action": "stop_all" }));
    assert_eq!(click("quit"), Some(Click::Quit));
    for other in ["questions", "running", "open:x:1", "apagar:chat:1", ""] {
      assert_eq!(click(other), None);
    }
  }

  #[test]
  fn count_shows_only_when_something_runs() {
    assert_eq!(count_title(0), None);
    assert_eq!(count_title(3).as_deref(), Some("3"));
  }
}
