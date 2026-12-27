//! Terminal do painel de código e janela de preview. Só no Mac e só pra janela principal.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, mpsc};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::windows::{bring_up, main_only};

struct Shell {
  master: Box<dyn MasterPty + Send>,
  input: mpsc::Sender<Vec<u8>>,
  killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct Shells {
  next: AtomicU32,
  open: Mutex<HashMap<u32, Shell>>,
}

impl Shells {
  pub fn close_all(&self) {
    for (_, mut shell) in self.open.lock().unwrap().drain() {
      let _ = shell.killer.kill();
    }
  }
}

/// A escrita trava enquanto o programa em primeiro plano não lê (colar um bloco durante um
/// `npm install`), então fica numa thread própria: na da janela, congelaria o app inteiro.
fn feed(mut writer: Box<dyn Write + Send>) -> mpsc::Sender<Vec<u8>> {
  let (input, typed) = mpsc::channel::<Vec<u8>>();
  std::thread::spawn(move || {
    for data in typed {
      if writer.write_all(&data).and_then(|_| writer.flush()).is_err() {
        break;
      }
    }
  });
  input
}

fn size(cols: u16, rows: u16) -> PtySize {
  PtySize { cols: cols.max(2), rows: rows.max(2), pixel_width: 0, pixel_height: 0 }
}

/// Só dentro da pasta do usuário ou de um disco externo, como na ponte.
fn allowed_dir(home: PathBuf, cwd: &str) -> Result<PathBuf, String> {
  let dir = PathBuf::from(cwd).canonicalize().map_err(|_| "a pasta desta conversa não existe neste Mac".to_string())?;
  let home = home.canonicalize().map_err(|e| e.to_string())?;
  if dir.is_dir() && (dir.starts_with(home) || dir.starts_with("/Volumes")) {
    Ok(dir)
  } else {
    Err("pasta não liberada pro terminal".into())
  }
}

#[tauri::command]
pub async fn terminal_open(
  window: WebviewWindow, shells: State<'_, Shells>, cwd: String, cols: u16, rows: u16, output: Channel<InvokeResponseBody>,
) -> Result<u32, String> {
  main_only(&window)?;
  let dir = allowed_dir(window.path().home_dir().map_err(|e| e.to_string())?, &cwd)?;
  let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
  let mut cmd = CommandBuilder::new(std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into()));
  cmd.arg("-l");
  cmd.cwd(dir);
  cmd.env("TERM", "xterm-256color");
  cmd.env("LANG", std::env::var("LANG").unwrap_or_else(|_| "pt_BR.UTF-8".into()));
  let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
  drop(pair.slave);
  let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
  let input = feed(pair.master.take_writer().map_err(|e| e.to_string())?);
  let id = shells.next.fetch_add(1, Ordering::Relaxed);
  shells.open.lock().unwrap().insert(id, Shell { master: pair.master, input, killer: child.clone_killer() });

  std::thread::spawn(move || {
    let mut buf = [0u8; 16 * 1024];
    while let Ok(n) = reader.read(&mut buf) {
      if n == 0 || output.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() {
        break;
      }
    }
    let _ = child.kill(); // a tela sumiu sem fechar o terminal
    let _ = child.wait();
    let _ = output.send(InvokeResponseBody::Raw(Vec::new()));
  });
  Ok(id)
}

#[tauri::command]
pub fn terminal_write(window: WebviewWindow, shells: State<'_, Shells>, id: u32, data: String) -> Result<(), String> {
  main_only(&window)?;
  let open = shells.open.lock().unwrap();
  open.get(&id).ok_or("terminal fechado")?.input.send(data.into_bytes()).map_err(|_| "terminal fechado".to_string())
}

#[tauri::command]
pub fn terminal_resize(window: WebviewWindow, shells: State<'_, Shells>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
  main_only(&window)?;
  let open = shells.open.lock().unwrap();
  open.get(&id).ok_or("terminal fechado")?.master.resize(size(cols, rows)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn terminal_close(window: WebviewWindow, shells: State<'_, Shells>, id: u32) -> Result<(), String> {
  main_only(&window)?;
  if let Some(mut shell) = shells.open.lock().unwrap().remove(&id) {
    let _ = shell.killer.kill();
  }
  Ok(())
}

fn is_local(url: &Url) -> bool {
  url.scheme() == "http" && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
}

/// Vale também para os quadros dentro da página: vídeo, mapa e pagamento vêm de fora.
fn may_load(url: &Url) -> bool {
  is_local(url) || matches!(url.scheme(), "https" | "about" | "blob" | "data")
}

/// O projeto roda numa janela sem capability: página de `localhost` não chama comando do app.
#[tauri::command]
pub async fn open_preview(app: AppHandle, window: WebviewWindow, url: String) -> Result<(), String> {
  main_only(&window)?;
  let url: Url = url.parse().map_err(|_| "endereço inválido".to_string())?;
  if !is_local(&url) {
    return Err("o preview só abre endereço deste Mac".into());
  }
  if let Some(open) = app.get_webview_window("preview") {
    open.navigate(url).map_err(|e| e.to_string())?;
    return bring_up(&open).map_err(|e| e.to_string());
  }
  WebviewWindowBuilder::new(&app, "preview", WebviewUrl::External(url))
    .title("Preview")
    .inner_size(1200.0, 800.0)
    .on_navigation(may_load)
    .build()
    .map(|_| ())
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
  use std::time::{Duration, Instant};

  use super::*;

  #[test]
  fn a_paste_nobody_reads_never_blocks_the_app() {
    let pair = native_pty_system().openpty(size(80, 24)).unwrap();
    let mut cmd = CommandBuilder::new("/bin/sh");
    cmd.args(["-c", "sleep 60; true"]);
    let mut child = pair.slave.spawn_command(cmd).unwrap();
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().unwrap();
    std::thread::spawn(move || std::io::copy(&mut reader, &mut std::io::sink()));
    let input = feed(pair.master.take_writer().unwrap());
    let shells = Shells::default();
    shells.open.lock().unwrap().insert(0, Shell { master: pair.master, input: input.clone(), killer: child.clone_killer() });

    let start = Instant::now();
    input.send(b"npm run build\r".repeat(2000)).unwrap();
    std::thread::sleep(Duration::from_millis(300)); // a escrita já está parada
    shells.open.lock().unwrap()[&0].master.resize(size(100, 30)).unwrap();
    shells.close_all();
    assert!(start.elapsed() < Duration::from_secs(2));
    child.wait().unwrap();
    let freed = (0..100).any(|_| {
      std::thread::sleep(Duration::from_millis(50));
      input.send(b"x".to_vec()).is_err()
    });
    assert!(freed, "a thread da escrita ficou presa");
  }

  #[test]
  fn only_this_mac_opens_in_preview() {
    let ok = |u: &str| is_local(&u.parse().unwrap());
    assert!(ok("http://localhost:5173/x") && ok("http://127.0.0.1:80"));
    assert!(!ok("https://localhost.evil.com") && !ok("http://localhost.evil.com") && !ok("http://localhost@evil.com") && !ok("file:///etc/passwd"));
  }

  #[test]
  fn preview_loads_embedded_pages() {
    let ok = |u: &str| may_load(&u.parse().unwrap());
    for good in ["http://localhost:5173/x", "https://www.youtube.com/embed/1", "about:srcdoc", "blob:http://localhost:5173/1", "data:text/html,x"] {
      assert!(ok(good), "{good}");
    }
    for bad in ["http://evil.com", "file:///etc/passwd", "tauri://localhost", "mailto:a@b.c"] {
      assert!(!ok(bad), "{bad}");
    }
  }

  #[test]
  fn terminal_stays_in_allowed_folders() {
    let home = std::env::temp_dir().join(format!("thribus-term-{}", std::process::id()));
    std::fs::create_dir_all(home.join("app")).unwrap();
    assert!(allowed_dir(home.clone(), home.join("app").to_str().unwrap()).is_ok());
    assert!(allowed_dir(home.clone(), "/etc").is_err());
    assert!(allowed_dir(home.clone(), &format!("{}/app/../..", home.display())).is_err());
    std::fs::remove_dir_all(home).unwrap();
  }
}
