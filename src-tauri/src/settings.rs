//! Preferências do app do Mac: atalho global, abrir com o Mac e editor.
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_autostart::AutoLaunchManager;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::process::blocking;
use crate::windows::trusted;
use crate::{paths, quick, tray};

const DEFAULT_SHORTCUT: &str = "Alt+Shift+Space";

fn default_shortcut() -> Option<String> {
  Some(DEFAULT_SHORTCUT.into())
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Saved {
  /// `null` no arquivo = o usuário desligou; ausente = ainda não escolheu.
  #[serde(default = "default_shortcut")]
  pub shortcut: Option<String>,
  #[serde(default)]
  pub editor: Option<String>,
}

pub struct Settings {
  file: PathBuf,
  saved: Mutex<Saved>,
}

impl Settings {
  fn load(file: PathBuf) -> Self {
    let saved = std::fs::read(&file).ok().and_then(|raw| serde_json::from_slice(&raw).ok());
    let saved = saved.unwrap_or(Saved { shortcut: default_shortcut(), editor: None });
    Settings { file, saved: Mutex::new(saved) }
  }

  pub fn get(&self) -> Saved {
    self.saved.lock().unwrap().clone()
  }

  fn update(&self, change: impl FnOnce(&mut Saved)) -> Result<(), String> {
    let mut saved = self.saved.lock().unwrap();
    let mut next = saved.clone();
    change(&mut next);
    let write = || -> std::io::Result<()> {
      if let Some(dir) = self.file.parent() {
        std::fs::create_dir_all(dir)?;
      }
      let draft = self.file.with_extension("json.tmp");
      std::fs::write(&draft, serde_json::to_vec_pretty(&next)?)?;
      std::fs::rename(draft, &self.file)
    };
    write().map_err(|e| format!("Não deu pra salvar a preferência: {e}"))?;
    *saved = next;
    Ok(())
  }
}

/// Recusa o que atrapalharia digitar ou usar os outros apps.
fn check(accelerator: &str) -> Result<Shortcut, String> {
  use Code::*;
  let shortcut: Shortcut = accelerator.parse().map_err(|_| format!("Não reconheci o atalho \"{accelerator}\"."))?;
  match (shortcut.mods, shortcut.key) {
    (
      _,
      MediaPlay | MediaPause | MediaPlayPause | MediaStop | MediaTrackNext | MediaTrackPrevious | AudioVolumeUp | AudioVolumeDown
      | AudioVolumeMute | CapsLock,
    ) => Err("Esta tecla não serve de atalho.".into()),
    (
      _,
      F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 | F11 | F12 | F13 | F14 | F15 | F16 | F17 | F18 | F19 | F20,
    ) => Ok(shortcut),
    (mods, _) if mods.is_empty() => Err("O atalho precisa de Option, Control ou Command junto.".into()),
    (Modifiers::SHIFT, _) => Err("Só Shift atrapalha a digitação. Junte Option, Control ou Command.".into()),
    (Modifiers::SUPER, key) if key != Space => {
      Err("Command com uma tecla só já é usado pelos apps. Junte Shift, Option ou Control.".into())
    }
    _ => Ok(shortcut),
  }
}

fn register(app: &AppHandle, shortcut: Shortcut) -> Result<(), String> {
  app
    .global_shortcut()
    .on_shortcut(shortcut, |app, _, event| {
      if event.state == ShortcutState::Pressed {
        quick::toggle(app);
      }
    })
    .map_err(|_| "O macOS não aceitou este atalho. Escolha outra combinação.".into())
}

/// Liga o novo antes de soltar o antigo: se falhar, o antigo continua valendo.
fn swap(app: &AppHandle, old: Option<Shortcut>, new: Option<Shortcut>) -> Result<(), String> {
  if old == new {
    return Ok(());
  }
  if let Some(new) = new {
    register(app, new)?;
  }
  if let Some(old) = old {
    app.global_shortcut().unregister(old).map_err(|e| e.to_string())?;
  }
  Ok(())
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
  let settings = Settings::load(app.path().app_config_dir()?.join("settings.json"));
  if let Some(Err(e)) = settings.get().shortcut.map(|s| check(&s).and_then(|s| register(app, s))) {
    log::warn!("atalho global: {e}");
  }
  app.manage(settings);
  Ok(())
}

#[derive(Serialize)]
pub struct MacSettings {
  shortcut: Option<String>,
  autostart: bool,
  editor: Option<String>,
  editors: Vec<&'static str>,
}

#[tauri::command]
pub async fn get_mac_settings(app: AppHandle, window: WebviewWindow) -> Result<MacSettings, String> {
  trusted(&window)?;
  blocking(move || {
    let Saved { shortcut, editor } = app.state::<Settings>().get();
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let editors: Vec<_> = paths::installed_editors(&home).into_iter().map(|(name, _)| name).collect();
    Ok(MacSettings {
      shortcut,
      autostart: app.try_state::<AutoLaunchManager>().is_some_and(|m| m.is_enabled().unwrap_or(false)),
      editor: editor.filter(|e| editors.contains(&e.as_str())),
      editors,
    })
  })
  .await
}

#[tauri::command]
pub async fn set_mac_shortcut(app: AppHandle, window: WebviewWindow, accelerator: Option<String>) -> Result<(), String> {
  trusted(&window)?;
  blocking(move || {
    let new = accelerator.as_deref().map(check).transpose()?;
    let settings = app.state::<Settings>();
    let old = settings.get().shortcut.and_then(|s| s.parse().ok()).filter(|s: &Shortcut| app.global_shortcut().is_registered(*s));
    swap(&app, old, new)?;
    if let Err(e) = settings.update(|s| s.shortcut = accelerator) {
      let _ = swap(&app, new, old);
      return Err(e);
    }
    tray::refresh(&app);
    Ok(())
  })
  .await
}

/// Solta o atalho enquanto o usuário grava outro, sem mexer na preferência: se o app fechar no
/// meio, ele volta ligado na próxima vez.
#[tauri::command]
pub async fn pause_mac_shortcut(app: AppHandle, window: WebviewWindow, paused: bool) -> Result<(), String> {
  trusted(&window)?;
  blocking(move || {
    let Some(saved) = app.state::<Settings>().get().shortcut.map(|s| check(&s)).transpose()? else { return Ok(()) };
    match (paused, app.global_shortcut().is_registered(saved)) {
      (true, true) => app.global_shortcut().unregister(saved).map_err(|e| e.to_string()),
      (false, false) => register(&app, saved),
      _ => Ok(()),
    }
  })
  .await
}

#[tauri::command]
pub async fn set_mac_autostart(app: AppHandle, window: WebviewWindow, on: bool) -> Result<(), String> {
  trusted(&window)?;
  blocking(move || {
    let manager = app.try_state::<AutoLaunchManager>().ok_or("Abrir com o Mac só funciona no app instalado.")?;
    let changed = if on { manager.enable() } else { manager.disable() };
    changed.map_err(|e| format!("Não deu pra mudar a abertura com o Mac: {e}"))
  })
  .await
}

#[tauri::command]
pub async fn set_mac_editor(
  app: AppHandle, window: WebviewWindow, settings: State<'_, Settings>, name: Option<String>,
) -> Result<(), String> {
  trusted(&window)?;
  let home = app.path().home_dir().map_err(|e| e.to_string())?;
  if let Some(name) = &name
    && !paths::installed_editors(&home).iter().any(|(installed, _)| installed == name)
  {
    return Err(format!("Não achei o {name} neste Mac."));
  }
  settings.update(|s| s.editor = name)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn refuses_shortcuts_that_break_normal_use() {
    for ok in [DEFAULT_SHORTCUT, "Alt+Space", "Control+Alt+B", "Command+Shift+K", "Command+Space", "F5", "Shift+F13", "Option+K"] {
      assert!(check(ok).is_ok(), "{ok}");
    }
    for bad in [
      "", "K", "Space", "Shift+K", "Shift+Space", "Command+C", "Command+1", "Command+Left", "Command+,", "Alt+", "Alt", "K+Alt",
      "Alt+Shift", "MediaPlayPause", "Alt+VolumeUp", "Alt+Banana",
    ] {
      assert!(check(bad).is_err(), "{bad}");
    }
  }

  #[test]
  fn same_shortcut_written_differently_is_the_same() {
    assert_eq!(check("Alt+Shift+Space"), check("shift+option+space"));
  }

  #[test]
  fn keeps_choices_between_runs() {
    let dir = std::env::temp_dir().join(format!("thribus-settings-{}", std::process::id()));
    let file = dir.join("app/settings.json");
    let first = Settings::load(file.clone());
    assert_eq!(first.get().shortcut.as_deref(), Some(DEFAULT_SHORTCUT));
    first.update(|s| s.shortcut = None).unwrap();
    first.update(|s| s.editor = Some("Zed".into())).unwrap();
    let again = Settings::load(file.clone()).get();
    assert_eq!((again.shortcut, again.editor.as_deref()), (None, Some("Zed")));
    std::fs::write(&file, "{ quebrado").unwrap();
    assert_eq!(Settings::load(file).get().shortcut.as_deref(), Some(DEFAULT_SHORTCUT));
    std::fs::remove_dir_all(dir).unwrap();
  }
}
