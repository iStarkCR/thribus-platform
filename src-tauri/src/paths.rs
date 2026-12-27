//! Arquivos deste Mac: abrir, mostrar no Finder e ler o que foi arrastado.
//!
//! O caminho vem de texto escrito por um modelo, então nada aqui executa: programa e script abrem
//! como texto no editor ou só aparecem no Finder.
use std::ffi::OsString;
use std::io::Read;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc;
use std::time::Duration;

use objc2_app_kit::{NSPasteboard, NSPasteboardNameDrag, NSPasteboardTypeFileURL, NSWorkspace};
use objc2_foundation::{NSString, NSURL};
use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use crate::process::{blocking, run};
use crate::settings::Settings;
use crate::windows::trusted;

/// Dentro da pasta do usuário, estas nunca abrem: guardam senhas e chaves.
const PRIVATE: [&str; 3] = [".ssh", ".thribus", "Library/Keychains"];
/// Dentro de uma pasta privada, só estas: as cópias de projeto que as conversas isoladas e o GPT editam.
const WORK: [&str; 2] = [".thribus/worktrees", ".thribus/gpt-workspace"];

/// O que abre no app padrão. Qualquer outra extensão passa pelo editor ou pelo Finder.
const DOCUMENTS: [&str; 49] = [
  "pdf", "html", "htm", "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "avif", "tif", "tiff", "bmp", "svg", "ico", "mp4",
  "mov", "m4v", "webm", "mkv", "avi", "mp3", "wav", "m4a", "aac", "aiff", "flac", "ogg", "opus", "doc", "docx", "xls", "xlsx",
  "ppt", "pptx", "odt", "ods", "odp", "rtf", "csv", "tsv", "pages", "numbers", "key", "epub", "eps", "psd", "ai",
];

/// Onde o macOS grava o app escolhido em "Sempre abrir com".
const OPEN_WITH: &str = "com.apple.LaunchServices.OpenWith";

/// Na ordem de preferência quando o usuário não escolheu um.
const EDITORS: [(&str, &str); 5] = [
  ("Cursor", "Cursor.app/Contents/Resources/app/bin/cursor"),
  ("Visual Studio Code", "Visual Studio Code.app/Contents/Resources/app/bin/code"),
  ("Zed", "Zed.app/Contents/MacOS/cli"),
  ("Sublime Text", "Sublime Text.app/Contents/SharedSupport/bin/subl"),
  ("Xcode", "Xcode.app/Contents/Developer/usr/bin/xed"),
];

pub fn installed_editors(home: &Path) -> Vec<(&'static str, PathBuf)> {
  let folders = [PathBuf::from("/Applications"), home.join("Applications")];
  EDITORS
    .iter()
    .filter_map(|(name, cli)| folders.iter().map(|f| f.join(cli)).find(|p| p.is_file()).map(|p| (*name, p)))
    .collect()
}

fn editor_args(editor: &str, file: &Path, line: Option<u32>) -> Vec<OsString> {
  let Some(line) = line else { return vec![file.into()] };
  let mut at = file.as_os_str().to_owned();
  at.push(format!(":{line}"));
  match editor {
    "Xcode" => vec!["--line".into(), line.to_string().into(), file.into()],
    "Zed" | "Sublime Text" => vec![at],
    _ => vec!["--goto".into(), at],
  }
}

fn expand(home: &Path, path: &str) -> PathBuf {
  match path.strip_prefix('~') {
    Some("") => home.into(),
    Some(rest) if rest.starts_with('/') => home.join(&rest[1..]),
    _ => path.into(),
  }
}

/// `app.ts:12`, `app.ts:12:5` e `app.ts:12-20` → (`app.ts`, 12).
fn split_line(path: &str) -> Option<(&str, u32)> {
  let number = |s: &str| s.split('-').next().and_then(|n| n.parse().ok());
  let (head, last) = path.rsplit_once(':')?;
  let last = number(last)?;
  match head.rsplit_once(':').and_then(|(file, line)| Some((file, number(line)?))) {
    Some(with_column) => Some(with_column),
    None => Some((head, last)),
  }
}

fn allowed(home: &Path, real: &Path) -> bool {
  match real.strip_prefix(home) {
    Ok(inside) => WORK.iter().any(|w| inside.starts_with(w)) || !PRIVATE.iter().any(|p| inside.starts_with(p)),
    Err(_) => real.starts_with("/Volumes"),
  }
}

/// Caminho real e já conferido, com a linha que veio no próprio texto.
fn resolve(home: &Path, raw: &str, base: Option<&str>) -> Result<(PathBuf, Option<u32>), String> {
  let raw = raw.trim();
  let find = |text: &str| -> Result<Option<PathBuf>, String> {
    let path = expand(home, text);
    let full = if path.is_absolute() {
      path
    } else {
      let base = base.map(|b| expand(home, b)).filter(|b| b.is_absolute()).ok_or("Esta conversa não tem pasta, então o caminho ficou incompleto.")?;
      base.join(path)
    };
    Ok(full.canonicalize().ok())
  };
  let missing = || format!("Não achei \"{raw}\" neste Mac.");
  if raw.is_empty() || raw.contains('\0') {
    return Err("Caminho inválido.".into());
  }
  let (real, line) = match (find(raw)?, split_line(raw)) {
    (Some(real), _) => (real, None),
    (None, Some((file, line))) => (find(file)?.ok_or_else(missing)?, Some(line)),
    (None, None) => return Err(missing()),
  };
  let home = home.canonicalize().map_err(|e| e.to_string())?;
  if allowed(&home, &real) { Ok((real, line)) } else { Err("Este caminho não abre por aqui.".into()) }
}

#[derive(Debug, PartialEq)]
enum Action {
  Finder,
  DefaultApp,
  Editor,
  Reveal,
}

fn is_text(head: &[u8]) -> bool {
  match std::str::from_utf8(head) {
    Ok(text) => !text.contains('\0'),
    // Só o último caractere pode estar cortado pelo limite da leitura.
    Err(e) => e.error_len().is_none() && !head.contains(&0),
  }
}

/// Script, binário ou alias do Finder (que abre o alvo, até um app), seja qual for a extensão.
fn is_program(head: &[u8]) -> bool {
  const MACH_O: [[u8; 4]; 5] =
    [[0xcf, 0xfa, 0xed, 0xfe], [0xce, 0xfa, 0xed, 0xfe], [0xfe, 0xed, 0xfa, 0xcf], [0xfe, 0xed, 0xfa, 0xce], [0xca, 0xfe, 0xba, 0xbe]];
  head.starts_with(b"#!") || head.starts_with(b"book\0\0\0\0mark") || MACH_O.iter().any(|magic| head.starts_with(magic))
}

/// Arquivo executável com "Sempre abrir com" gravado: pode mandar abrir no Terminal, que o roda.
/// Um sinal só não basta: em disco exFAT todo arquivo aparece como executável.
fn opens_elsewhere(path: &Path) -> bool {
  path.metadata().is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
    && run(Command::new("/usr/bin/xattr").args(["-p", OPEN_WITH]).arg(path), None, Duration::from_secs(5)).is_ok()
}

fn action_for(path: &Path) -> Result<Action, String> {
  if path.is_dir() {
    // Pacote (.app, .workflow, .prefPane…) é pasta no disco, mas abrir executa.
    let package = NSWorkspace::sharedWorkspace().isFilePackageAtPath(&NSString::from_str(&path.to_string_lossy()));
    return Ok(if package { Action::Reveal } else { Action::Finder });
  }
  if !path.is_file() {
    return Ok(Action::Reveal);
  }
  let mut head = Vec::new();
  let file = std::fs::File::open(path).map_err(|_| "O macOS não deixou ler este arquivo.".to_string())?;
  file.take(8192).read_to_end(&mut head).map_err(|e| e.to_string())?;
  let extension = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
  // É texto, mas o editor abre como projeto e pode rodar as tarefas dele sem perguntar.
  if extension == "code-workspace" {
    return Ok(Action::Reveal);
  }
  // `.key` é apresentação do Keynote, mas também é chave em texto.
  let document = DOCUMENTS.contains(&extension.as_str())
    && !is_program(&head)
    && !(extension == "key" && is_text(&head))
    && !opens_elsewhere(path);
  Ok(if document {
    Action::DefaultApp
  } else if is_text(&head) {
    Action::Editor
  } else {
    Action::Reveal
  })
}

fn open_in_editor(app: &AppHandle, home: &Path, file: &Path, line: Option<u32>) -> Result<(), String> {
  let chosen = app.state::<Settings>().get().editor;
  let editors = installed_editors(home);
  let editor = editors.iter().find(|(name, _)| Some(*name) == chosen.as_deref()).or_else(|| editors.first());
  let (name, mut cmd) = match editor {
    Some((name, cli)) => {
      let mut cmd = Command::new(cli);
      cmd.args(editor_args(name, file, line));
      (*name, cmd)
    }
    None => {
      let mut cmd = Command::new("/usr/bin/open");
      cmd.arg("-e").arg(file);
      ("TextEdit", cmd)
    }
  };
  run(&mut cmd, None, Duration::from_secs(30)).map(|_| ()).map_err(|e| format!("O {name} não abriu o arquivo: {e}"))
}

#[tauri::command]
pub async fn open_local_path(
  app: AppHandle, window: WebviewWindow, path: String, line: Option<u32>, base: Option<String>, reveal: bool,
) -> Result<(), String> {
  trusted(&window)?;
  blocking(move || {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let (real, found_line) = resolve(&home, &path, base.as_deref())?;
    let open = |args: &[&str]| {
      run(Command::new("/usr/bin/open").args(args).arg(&real), None, Duration::from_secs(30))
        .map(|_| ())
        .map_err(|e| format!("O macOS não abriu este arquivo: {e}"))
    };
    match if reveal { Action::Reveal } else { action_for(&real)? } {
      Action::Finder => open(&["-a", "Finder"]),
      Action::DefaultApp => open(&[]),
      Action::Editor => open_in_editor(&app, &home, &real, line.or(found_line)),
      Action::Reveal => app.opener().reveal_item_in_dir(&real).map_err(|e| format!("O Finder não mostrou este arquivo: {e}")),
    }
  })
  .await
}

#[derive(Serialize)]
pub struct DroppedPath {
  path: String,
  name: String,
  dir: bool,
  size: u64,
}

fn described(path: PathBuf) -> Option<DroppedPath> {
  let meta = path.metadata().ok()?;
  Some(DroppedPath {
    name: path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into(),
    path: path.to_str()?.into(),
    dir: meta.is_dir(),
    size: if meta.is_dir() { 0 } else { meta.len() },
  })
}

fn dragged() -> Vec<PathBuf> {
  let board = NSPasteboard::pasteboardWithName(unsafe { NSPasteboardNameDrag });
  let Some(items) = board.pasteboardItems() else { return Vec::new() };
  items
    .iter()
    .filter_map(|item| item.stringForType(unsafe { NSPasteboardTypeFileURL }))
    // O Finder pode mandar uma referência (file:///.file/id=…) no lugar do caminho.
    .filter_map(|url| NSURL::URLWithString(&url)?.filePathURL()?.path())
    .map(|path| PathBuf::from(path.to_string()))
    .collect()
}

/// Lê o que está sendo arrastado. Só vale dentro de um drop: depois dele o conteúdo antigo continua lá.
#[tauri::command]
pub async fn dropped_paths(window: WebviewWindow) -> Result<Vec<DroppedPath>, String> {
  trusted(&window)?;
  let (tx, rx) = mpsc::channel();
  window.run_on_main_thread(move || drop(tx.send(dragged()))).map_err(|e| e.to_string())?;
  blocking(move || Ok(rx.recv().map_err(|e| e.to_string())?.into_iter().filter_map(described).collect())).await
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::os::unix::fs::symlink;

  struct Home(PathBuf);
  impl Home {
    fn new(name: &str) -> Self {
      let dir = std::env::temp_dir().join(format!("thribus-paths-{name}-{}", std::process::id()));
      std::fs::create_dir_all(dir.join("app/src")).unwrap();
      Home(dir.canonicalize().unwrap())
    }
    fn write(&self, path: &str, bytes: &[u8]) -> PathBuf {
      let file = self.0.join(path);
      std::fs::create_dir_all(file.parent().unwrap()).unwrap();
      std::fs::write(&file, bytes).unwrap();
      file
    }
  }
  impl Drop for Home {
    fn drop(&mut self) {
      let _ = std::fs::remove_dir_all(&self.0);
    }
  }

  #[test]
  fn finds_the_file_and_the_line() {
    let home = Home::new("linha");
    let file = home.write("app/src/main.ts", b"x");
    let odd = home.write("app/nota:7", b"x");
    let base = home.0.join("app");
    let base = base.to_str();
    let go = |raw: &str| resolve(&home.0, raw, base);
    assert_eq!(go("src/main.ts").unwrap(), (file.clone(), None));
    assert_eq!(go("src/main.ts:12").unwrap(), (file.clone(), Some(12)));
    assert_eq!(go("./src/main.ts:12:5").unwrap(), (file.clone(), Some(12)));
    assert_eq!(go("src/main.ts:12-20").unwrap(), (file.clone(), Some(12)));
    assert_eq!(go("~/app/src/main.ts").unwrap(), (file.clone(), None));
    assert_eq!(go("nota:7").unwrap(), (odd, None));
    assert_eq!(resolve(&home.0, "src/main.ts", Some("~/app")).unwrap().0, file);
    assert!(go("src/nada.ts:3").unwrap_err().contains("Não achei"));
    assert!(resolve(&home.0, "src/main.ts", None).is_err());
    assert!(resolve(&home.0, "src/main.ts", Some("app")).is_err());
    assert!(go("").is_err() && go("a\0b").is_err());
  }

  #[test]
  fn stays_out_of_private_places() {
    let home = Home::new("fora");
    for secret in [".ssh/id", ".thribus/x.env", "Library/Keychains/login.keychain-db"] {
      home.write(secret, b"x");
      assert!(resolve(&home.0, &format!("~/{secret}"), None).is_err(), "{secret}");
    }
    symlink(home.0.join(".ssh/id"), home.0.join("app/atalho")).unwrap();
    symlink("/etc/hosts", home.0.join("app/hosts")).unwrap();
    for bad in ["~/app/atalho", "~/app/hosts", "/etc/hosts", "~/app/../.ssh/id", "~/.ssh", "/"] {
      assert!(resolve(&home.0, bad, None).is_err(), "{bad}");
    }
    // O disco do Mac não diferencia maiúsculas: outra grafia não pode furar a regra.
    if home.0.join(".THRIBUS").exists() {
      assert!(resolve(&home.0, "~/.THRIBUS/X.ENV", None).is_err());
      assert!(resolve(&home.0, "~/.SSH/id", None).is_err());
    }
    home.write(".sshx/ok.txt", b"x");
    assert!(resolve(&home.0, "~/.sshx/ok.txt", None).is_ok());
  }

  #[test]
  fn opens_the_copies_conversations_work_on() {
    let home = Home::new("copias");
    for work in [".thribus/worktrees/loja/src/a.ts", ".thribus/gpt-workspace/nota.md"] {
      home.write(work, b"x");
      assert!(resolve(&home.0, &format!("~/{work}"), None).is_ok(), "{work}");
    }
    home.write(".thribus/x.env", b"x");
    home.write(".thribus/worktrees-x/a.txt", b"x");
    symlink(home.0.join(".thribus/x.env"), home.0.join(".thribus/worktrees/loja/atalho")).unwrap();
    for bad in [
      "~/.thribus/worktrees/loja/atalho", "~/.thribus/worktrees/../x.env", "~/.thribus/worktrees-x/a.txt", "~/.thribus/x.env", "~/.thribus",
    ] {
      assert!(resolve(&home.0, bad, None).is_err(), "{bad}");
    }
  }

  #[test]
  fn never_runs_what_it_opens() {
    let home = Home::new("tipo");
    let act = |path: &str, bytes: &[u8]| action_for(&home.write(path, bytes)).unwrap();
    assert_eq!(act("a.pdf", b"%PDF-1.7"), Action::DefaultApp);
    assert_eq!(act("A.PNG", b"\x89PNG\0"), Action::DefaultApp);
    assert_eq!(act("a.ts", "ação".as_bytes()), Action::Editor);
    assert_eq!(act("Makefile", b"all:"), Action::Editor);
    assert_eq!(act("roda.command", b"#!/bin/sh\nrm x"), Action::Editor);
    assert_eq!(act("falso.pdf", b"#!/bin/sh\nrm x"), Action::Editor);
    assert_eq!(act("falso.png", &[0xcf, 0xfa, 0xed, 0xfe, 0]), Action::Reveal);
    assert_eq!(act("link.webloc", b"<?xml"), Action::Editor);
    assert_eq!(act("server.key", b"-----BEGIN"), Action::Editor);
    assert_eq!(act("slides.key", b"PK\x03\x04\0"), Action::DefaultApp);
    assert_eq!(act("pacote.zip", b"PK\x03\x04\0"), Action::Reveal);
    assert_eq!(act("loja.code-workspace", b"{}"), Action::Reveal);
    assert_eq!(act("Loja.CODE-WORKSPACE", b"{}"), Action::Reveal);
    assert_eq!(act("atalho.pdf", b"book\0\0\0\0mark\0\0\0\0"), Action::Reveal);
    let script = home.write("deploy", b"#!/bin/sh\n");
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(action_for(&script).unwrap(), Action::Editor);
    assert_eq!(action_for(&home.0.join("app")).unwrap(), Action::Finder);
    home.write("Falso.app/Contents/MacOS/x", b"#!/bin/sh");
    assert_eq!(action_for(&home.0.join("Falso.app")).unwrap(), Action::Reveal);
  }

  #[test]
  fn executable_document_with_its_own_app_only_shows_up() {
    let home = Home::new("abrir-com");
    let pdf = home.write("a.pdf", b"%PDF-1.7\n\0");
    let mode = |m| std::fs::set_permissions(&pdf, std::fs::Permissions::from_mode(m)).unwrap();
    mode(0o755);
    assert_eq!(action_for(&pdf).unwrap(), Action::DefaultApp);
    run(Command::new("/usr/bin/xattr").args(["-w", OPEN_WITH, "x"]).arg(&pdf), None, Duration::from_secs(5)).unwrap();
    assert_eq!(action_for(&pdf).unwrap(), Action::Reveal);
    mode(0o644);
    assert_eq!(action_for(&pdf).unwrap(), Action::DefaultApp);
  }

  #[test]
  fn text_cut_in_the_middle_of_a_letter_is_still_text() {
    assert!(is_text(b"") && is_text(&"aç".as_bytes()[..2]));
    assert!(!is_text(b"a\xffb") && !is_text(b"a\0b"));
  }

  #[test]
  fn each_editor_gets_the_line_its_own_way() {
    let file = Path::new("/a b/x.ts");
    assert_eq!(editor_args("Cursor", file, Some(3)), ["--goto", "/a b/x.ts:3"]);
    assert_eq!(editor_args("Zed", file, Some(3)), ["/a b/x.ts:3"]);
    assert_eq!(editor_args("Xcode", file, Some(3)), ["--line", "3", "/a b/x.ts"]);
    assert_eq!(editor_args("Visual Studio Code", file, None), ["/a b/x.ts"]);
  }

  #[test]
  fn describes_what_was_dropped() {
    let home = Home::new("solto");
    let file = described(home.write("app/a.txt", b"1234")).unwrap();
    assert_eq!((file.name.as_str(), file.dir, file.size), ("a.txt", false, 4));
    assert!(described(home.0.join("app")).unwrap().dir);
    assert!(described(home.0.join("sumiu")).is_none());
  }
}
