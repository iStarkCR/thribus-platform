//! Notas (AppleScript) e Atalhos (programa `shortcuts`).
//!
//! O texto do usuário vai sempre como argumento do processo, nunca dentro do script: assim um
//! título com aspas ou comandos é só texto.
use std::process::Command;
use std::time::Duration;

use tauri::WebviewWindow;

use crate::process::{blocking, run};
use crate::windows::trusted;

const CREATE_NOTE: &str = r#"
on run argv
	tell application "Notes" to make new note with properties {name:item 1 of argv, body:item 2 of argv}
end run
"#;

fn note_error(message: String) -> String {
  // -1743: o usuário negou o controle do Notas.
  if message.contains("-1743") {
    "O app não tem permissão pra usar o Notas. Libere em Ajustes do Sistema > Privacidade e Segurança > Automação.".into()
  } else {
    format!("O Notas não criou a nota: {message}")
  }
}

/// Cria na pasta padrão do Notas. Aceita HTML simples.
#[tauri::command]
pub async fn create_note(window: WebviewWindow, title: String, html: String) -> Result<(), String> {
  trusted(&window)?;
  blocking(move || {
    // O limite conta também o tempo do pedido de permissão do macOS na primeira vez.
    run(Command::new("/usr/bin/osascript").args(["-", &title, &html]), Some(CREATE_NOTE.into()), Duration::from_secs(90))
      .map(|_| ())
      .map_err(note_error)
  })
  .await
}

#[tauri::command]
pub async fn list_shortcuts(window: WebviewWindow) -> Result<Vec<String>, String> {
  trusted(&window)?;
  blocking(|| {
    let out = run(Command::new("/usr/bin/shortcuts").arg("list"), None, Duration::from_secs(20))
      .map_err(|e| format!("Não deu pra listar os Atalhos: {e}"))?;
    Ok(out.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect())
  })
  .await
}

#[tauri::command]
pub async fn run_shortcut(window: WebviewWindow, name: String, input: Option<String>) -> Result<String, String> {
  trusted(&window)?;
  // Começando com "-", o programa leria o nome como opção.
  if name.trim().is_empty() || name.starts_with('-') {
    return Err("Nome de atalho inválido.".into());
  }
  blocking(move || {
    let mut cmd = Command::new("/usr/bin/shortcuts");
    cmd.args(["run", &name]);
    if input.is_some() {
      cmd.args(["--input-path", "-"]);
    }
    run(&mut cmd, input, Duration::from_secs(120)).map_err(|e| format!("O atalho \"{name}\" falhou: {e}"))
  })
  .await
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn denied_permission_says_where_to_allow() {
    let denied = note_error("execution error: Not authorized to send Apple events to Notes. (-1743)".into());
    assert!(denied.contains("Automação"));
    assert_eq!(note_error("erro x".into()), "O Notas não criou a nota: erro x");
  }
}
