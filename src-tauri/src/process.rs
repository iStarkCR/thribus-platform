//! Programas externos com limite de tempo, sempre fora da thread da janela.
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

pub async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

fn drain(mut pipe: impl Read + Send + 'static) -> mpsc::Receiver<Vec<u8>> {
  let (tx, rx) = mpsc::channel();
  std::thread::spawn(move || {
    let mut out = Vec::new();
    let _ = pipe.read_to_end(&mut out);
    let _ = tx.send(out);
  });
  rx
}

/// Devolve a saída do programa. Passou do limite, ele é encerrado.
pub fn run(cmd: &mut Command, input: Option<String>, limit: Duration) -> Result<String, String> {
  let stdin = if input.is_some() { Stdio::piped() } else { Stdio::null() };
  let mut child = cmd.stdin(stdin).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
  let out = child.stdout.take().map(drain);
  let err = child.stderr.take().map(drain);
  if let (Some(mut pipe), Some(text)) = (child.stdin.take(), input) {
    std::thread::spawn(move || {
      let _ = pipe.write_all(text.as_bytes());
    });
  }
  let end = Instant::now() + limit;
  let status = loop {
    match child.try_wait().map_err(|e| e.to_string())? {
      Some(status) => break status,
      None if Instant::now() >= end => {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("passou de {} segundos e foi interrompido", limit.as_secs()));
      }
      None => std::thread::sleep(Duration::from_millis(40)),
    }
  };
  // Um neto pode ficar com o cano aberto depois que o programa terminou: não espera por ele.
  let text = |pipe: Option<mpsc::Receiver<Vec<u8>>>| {
    let bytes = pipe.and_then(|rx| rx.recv_timeout(Duration::from_secs(1)).ok()).unwrap_or_default();
    String::from_utf8_lossy(&bytes).trim().to_string()
  };
  if status.success() {
    return Ok(text(out));
  }
  let message = text(err);
  Err(if message.is_empty() { format!("terminou com erro ({status})") } else { message })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn returns_output_error_and_stops_what_hangs() {
    let sh = |script: &str, input: Option<&str>, ms| {
      run(Command::new("/bin/sh").args(["-c", script]), input.map(String::from), Duration::from_millis(ms))
    };
    assert_eq!(sh("cat", Some("olá"), 5000).unwrap(), "olá");
    assert_eq!(sh("echo ruim >&2; exit 3", None, 5000).unwrap_err(), "ruim");
    let start = Instant::now();
    assert!(sh("exec sleep 20", None, 200).unwrap_err().contains("interrompido"));
    assert!(start.elapsed() < Duration::from_secs(5));
  }
}
