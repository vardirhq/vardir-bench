#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::process::Command;
use std::io::ErrorKind;
use std::path::Path;
use tauri::Manager;

#[derive(Debug, Clone, Serialize)]
struct AdbDevice {
  serial: String,
  state: String,
  model: Option<String>,
  android_version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct AdbScanResult {
  devices: Vec<AdbDevice>,
  error: Option<String>,
  adb_path: Option<String>,
  raw_devices_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct AdbGrantResult {
  permission: String,
  ok: bool,
  error: Option<String>,
}

fn resolve_adb_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
  if let Ok(p) = std::env::var("PHONE_TRANSFER_ADB") {
    let pb = std::path::PathBuf::from(p);
    if pb.exists() {
      return Ok(pb);
    }
  }

  // Prefer an adb binary bundled with the app.
  let mut candidates: Vec<std::path::PathBuf> = vec![];

  if let Ok(dir) = app.path().resource_dir() {
    candidates.push(dir.join("adb"));
    candidates.push(dir.join("platform-tools").join("adb"));
    candidates.push(dir.join("bin").join("adb"));
  }

  if let Ok(exe) = std::env::current_exe() {
    if let Some(dir) = exe.parent() {
      candidates.push(dir.join("adb"));
    }
  }

  for c in candidates {
    if c.exists() {
      return Ok(c);
    }
  }

  // Fallback to PATH.
  Ok(std::path::PathBuf::from("adb"))
}

fn ensure_executable_copy(app: &tauri::AppHandle, adb_path: &std::path::Path) -> Result<std::path::PathBuf, String> {
  // If adb comes from PATH, just use it.
  if adb_path == std::path::Path::new("adb") {
    return Ok(adb_path.to_path_buf());
  }

  // Try using adb_path directly if executable.
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = fs::metadata(adb_path) {
      if meta.is_file() && (meta.permissions().mode() & 0o111) != 0 {
        return Ok(adb_path.to_path_buf());
      }
    }
  }

  // Otherwise, copy it into an app-owned directory and set executable bits.
  let dst_dir = app
    .path()
    .app_local_data_dir()
    .map_err(|_| "Failed to resolve app local data dir.".to_string())?
    .join("bundled-tools");

  fs::create_dir_all(&dst_dir).map_err(|e| format!("Failed to create tools dir: {e}"))?;

  let dst = dst_dir.join("adb");
  fs::copy(adb_path, &dst).map_err(|e| format!("Failed to copy bundled adb: {e}"))?;

  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = fs::metadata(&dst)
      .map_err(|e| format!("Failed to stat copied adb: {e}"))?
      .permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&dst, perms).map_err(|e| format!("Failed to set adb permissions: {e}"))?;
  }

  Ok(dst)
}

#[derive(Debug, Clone)]
struct AdbRunner {
  adb_path: std::path::PathBuf,
}

impl AdbRunner {
  fn new(app: &tauri::AppHandle) -> Result<Self, String> {
    let adb_path = resolve_adb_path(app)?;
    let adb_path = ensure_executable_copy(app, &adb_path)?;
    Ok(Self { adb_path })
  }

  fn run(&self, args: &[&str]) -> Result<String, String> {
    let output = Command::new(&self.adb_path)
    .args(args)
    .output()
    .map_err(|e| format!("Failed to run adb: {e}"))?;

  if output.status.success() {
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
  } else {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Err(if !stderr.is_empty() { stderr } else { stdout })
  }
  }

  fn run_timeout(&self, timeout_secs: u64, args: &[&str]) -> Result<String, String> {
    // Linux-only project: prefer using coreutils `timeout` to avoid hanging UI if adb blocks.
    let output = Command::new("timeout")
      .arg(format!("{timeout_secs}s"))
      .arg(&self.adb_path)
      .args(args)
      .output();

    let output = match output {
      Ok(v) => v,
      Err(e) if e.kind() == ErrorKind::NotFound => return self.run(args),
      Err(e) => return Err(format!("Failed to run timeout: {e}")),
    };

    if output.status.success() {
      return Ok(String::from_utf8_lossy(&output.stdout).to_string());
    }

    if output.status.code() == Some(124) {
      return Err(format!("ADB timed out after {timeout_secs}s"));
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Err(if !stderr.is_empty() { stderr } else { stdout })
  }
}

fn adb_getprop(adb: &AdbRunner, serial: &str, key: &str) -> Option<String> {
  let out = adb.run_timeout(1, &["-s", serial, "shell", "getprop", key]).ok()?;
  let s = out.trim().to_string();
  if s.is_empty() { None } else { Some(s) }
}

#[tauri::command]
async fn adb_scan(app: tauri::AppHandle) -> AdbScanResult {
  // `adb devices` can occasionally block (USB stack / daemon issues). Run this on a blocking worker
  // so the UI thread stays responsive.
  match tauri::async_runtime::spawn_blocking(move || adb_scan_impl(app)).await {
    Ok(v) => v,
    Err(e) => AdbScanResult {
      devices: vec![],
      error: Some(format!("adb_scan task failed: {e}")),
      adb_path: None,
      raw_devices_output: None,
    },
  }
}

fn adb_scan_impl(app: tauri::AppHandle) -> AdbScanResult {
  let adb = match AdbRunner::new(&app) {
    Ok(v) => v,
    Err(e) => {
      return AdbScanResult {
        devices: vec![],
        error: Some(e),
        adb_path: None,
        raw_devices_output: None,
      }
    }
  };

  let devices_out = match adb.run_timeout(2, &["devices"]) {
    Ok(v) => v,
    Err(e) => {
      // If PATH and bundled lookups both fail, give a more specific hint.
      if e.contains("No such file") || e.contains("not found") {
        return AdbScanResult {
          devices: vec![],
          error: Some(
            "Android device detection requires an ADB binary. This build did not find a bundled ADB and none was found on PATH."
              .to_string(),
          ),
          adb_path: Some(adb.adb_path.display().to_string()),
          raw_devices_output: None,
        };
      }
      return AdbScanResult {
        devices: vec![],
        error: Some(e),
        adb_path: Some(adb.adb_path.display().to_string()),
        raw_devices_output: None,
      }
    }
  };

  let mut devices: Vec<AdbDevice> = vec![];
  for line in devices_out.lines() {
    let line = line.trim();
    if line.is_empty() {
      continue;
    }
    if line.starts_with("List of devices attached") {
      continue;
    }
    // Format: <serial>\t<state>
    // Edge cases include: "no permissions (...)" which contains spaces.
    let (serial, rest) = match line.split_once(char::is_whitespace) {
      Some((a, b)) => (a.trim(), b.trim()),
      None => continue,
    };
    if serial.is_empty() || rest.is_empty() {
      continue;
    }

    let state = if rest.starts_with("device") {
      "device".to_string()
    } else if rest.starts_with("unauthorized") {
      "unauthorized".to_string()
    } else if rest.starts_with("offline") {
      "offline".to_string()
    } else if rest.starts_with("no permissions") {
      "no_permissions".to_string()
    } else {
      rest.split_whitespace().next().unwrap_or(rest).to_string()
    };

    let (model, android_version) = if state == "device" {
      (
        adb_getprop(&adb, serial, "ro.product.model"),
        adb_getprop(&adb, serial, "ro.build.version.release"),
      )
    } else {
      (None, None)
    };

    devices.push(AdbDevice {
      serial: serial.to_string(),
      state,
      model,
      android_version,
    });
  }

  AdbScanResult {
    devices,
    error: None,
    adb_path: Some(adb.adb_path.display().to_string()),
    raw_devices_output: Some(devices_out),
  }
}

fn adb_serial_from_id(id: &str) -> &str {
  id.strip_prefix("adb:").unwrap_or(id)
}

#[tauri::command]
async fn adb_shell(app: tauri::AppHandle, serial: String, timeout_secs: u64, args: Vec<String>) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_shell_impl(app, serial, timeout_secs, args))
    .await
    .map_err(|e| format!("adb_shell task failed: {e}"))?
}

fn adb_shell_impl(app: tauri::AppHandle, serial: String, timeout_secs: u64, args: Vec<String>) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  let timeout_secs = timeout_secs.max(1).min(60 * 60);
  let mut full: Vec<String> = vec!["-s".into(), serial, "shell".into()];
  full.extend(args);
  let refs: Vec<&str> = full.iter().map(|s| s.as_str()).collect();
  adb.run_timeout(timeout_secs, &refs)
}

#[tauri::command]
async fn adb_pull(app: tauri::AppHandle, serial: String, remote: String, local: String, timeout_secs: u64) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_pull_impl(app, serial, remote, local, timeout_secs))
    .await
    .map_err(|e| format!("adb_pull task failed: {e}"))?
}

fn adb_pull_impl(app: tauri::AppHandle, serial: String, remote: String, local: String, timeout_secs: u64) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  let timeout_secs = timeout_secs.max(1).min(24 * 60 * 60);
  if let Some(parent) = Path::new(&local).parent() {
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create folder {}: {e}", parent.display()))?;
  }
  adb.run_timeout(timeout_secs, &["-s", &serial, "pull", &remote, &local])
}

#[tauri::command]
async fn adb_push(app: tauri::AppHandle, serial: String, local: String, remote: String, timeout_secs: u64) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_push_impl(app, serial, local, remote, timeout_secs))
    .await
    .map_err(|e| format!("adb_push task failed: {e}"))?
}

fn adb_push_impl(app: tauri::AppHandle, serial: String, local: String, remote: String, timeout_secs: u64) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  let timeout_secs = timeout_secs.max(1).min(24 * 60 * 60);
  if !Path::new(&local).exists() {
    return Err(format!("Local path not found: {local}"));
  }
  adb.run_timeout(timeout_secs, &["-s", &serial, "push", &local, &remote])
}

#[tauri::command]
async fn adb_install_apk(app: tauri::AppHandle, serial: String, apk_path: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || adb_install_apk_impl(app, serial, apk_path))
    .await
    .map_err(|e| format!("adb_install_apk task failed: {e}"))?
}

fn adb_install_apk_impl(app: tauri::AppHandle, serial: String, apk_path: String) -> Result<(), String> {
  if !std::path::Path::new(&apk_path).exists() {
    return Err(format!("APK not found: {apk_path}"));
  }
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  // -r: replace existing
  adb.run(&["-s", &serial, "install", "-r", &apk_path])?;
  Ok(())
}

#[tauri::command]
async fn adb_start_activity(app: tauri::AppHandle, serial: String, component: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || adb_start_activity_impl(app, serial, component))
    .await
    .map_err(|e| format!("adb_start_activity task failed: {e}"))?
}

fn adb_start_activity_impl(app: tauri::AppHandle, serial: String, component: String) -> Result<(), String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  adb.run(&["-s", &serial, "shell", "am", "start", "-n", &component])?;
  Ok(())
}

#[tauri::command]
async fn adb_start_foreground_service(app: tauri::AppHandle, serial: String, component: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || adb_start_foreground_service_impl(app, serial, component))
    .await
    .map_err(|e| format!("adb_start_foreground_service task failed: {e}"))?
}

fn adb_start_foreground_service_impl(app: tauri::AppHandle, serial: String, component: String) -> Result<(), String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  // Android O+: start-foreground-service. Fall back to startservice for older/quirky devices.
  match adb.run(&["-s", &serial, "shell", "am", "start-foreground-service", "-n", &component]) {
    Ok(_) => Ok(()),
    Err(_) => {
      adb.run(&["-s", &serial, "shell", "am", "startservice", "-n", &component])?;
      Ok(())
    }
  }
}

#[tauri::command]
async fn adb_forward(app: tauri::AppHandle, serial: String, local_port: u16, remote_port: u16) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || adb_forward_impl(app, serial, local_port, remote_port))
    .await
    .map_err(|e| format!("adb_forward task failed: {e}"))?
}

fn adb_forward_impl(app: tauri::AppHandle, serial: String, local_port: u16, remote_port: u16) -> Result<(), String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  adb.run(&[
    "-s",
    &serial,
    "forward",
    &format!("tcp:{local_port}"),
    &format!("tcp:{remote_port}")
  ])?;
  Ok(())
}

#[tauri::command]
async fn adb_forward_list(app: tauri::AppHandle, serial: String) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_forward_list_impl(app, serial))
    .await
    .map_err(|e| format!("adb_forward_list task failed: {e}"))?
}

fn adb_forward_list_impl(app: tauri::AppHandle, serial: String) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  adb.run(&["-s", &serial, "forward", "--list"])
}

#[tauri::command]
async fn adb_logcat(app: tauri::AppHandle, serial: String, filter: String, lines: u16) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_logcat_impl(app, serial, filter, lines))
    .await
    .map_err(|e| format!("adb_logcat task failed: {e}"))?
}

fn adb_logcat_impl(app: tauri::AppHandle, serial: String, filter: String, lines: u16) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  let lines = lines.max(1).min(500);
  // `logcat -d -t <N>` prints the last N lines from the buffer.
  adb.run(&["-s", &serial, "logcat", "-d", "-t", &lines.to_string(), &filter])
}

#[tauri::command]
async fn adb_exec_out_run_as_cat(app: tauri::AppHandle, serial: String, package: String, rel_path: String) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_exec_out_run_as_cat_impl(app, serial, package, rel_path))
    .await
    .map_err(|e| format!("adb_exec_out_run_as_cat task failed: {e}"))?
}

fn adb_exec_out_run_as_cat_impl(app: tauri::AppHandle, serial: String, package: String, rel_path: String) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  adb.run(&[
    "-s",
    &serial,
    "exec-out",
    "run-as",
    &package,
    "cat",
    &rel_path
  ])
}

#[tauri::command]
async fn adb_pm_grant_permissions(
  app: tauri::AppHandle,
  serial: String,
  package: String,
  permissions: Vec<String>,
) -> Result<Vec<AdbGrantResult>, String> {
  tauri::async_runtime::spawn_blocking(move || adb_pm_grant_permissions_impl(app, serial, package, permissions))
    .await
    .map_err(|e| format!("adb_pm_grant_permissions task failed: {e}"))?
}

fn adb_pm_grant_permissions_impl(
  app: tauri::AppHandle,
  serial: String,
  package: String,
  permissions: Vec<String>,
) -> Result<Vec<AdbGrantResult>, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();

  let mut results: Vec<AdbGrantResult> = vec![];
  for perm in permissions {
    let r = adb.run_timeout(2, &["-s", &serial, "shell", "pm", "grant", &package, &perm]);
    match r {
      Ok(_) => results.push(AdbGrantResult {
        permission: perm,
        ok: true,
        error: None,
      }),
      Err(e) => results.push(AdbGrantResult {
        permission: perm,
        ok: false,
        error: Some(e),
      }),
    }
  }

  Ok(results)
}

#[derive(Debug, Clone, Serialize)]
struct HttpProbeResult {
  ok: bool,
  status_line: Option<String>,
  body: Option<String>,
  error: Option<String>,
}

#[tauri::command]
async fn http_probe_localhost(port: u16, path: String) -> HttpProbeResult {
  match tauri::async_runtime::spawn_blocking(move || http_probe_localhost_impl(port, path)).await {
    Ok(v) => v,
    Err(e) => HttpProbeResult {
      ok: false,
      status_line: None,
      body: None,
      error: Some(format!("http_probe_localhost task failed: {e}")),
    },
  }
}

fn http_probe_localhost_impl(port: u16, path: String) -> HttpProbeResult {
  let addr = format!("127.0.0.1:{port}");
  let mut stream = match TcpStream::connect(addr) {
    Ok(s) => s,
    Err(e) => {
      return HttpProbeResult {
        ok: false,
        status_line: None,
        body: None,
        error: Some(format!("connect failed: {e}")),
      }
    }
  };

  let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(2)));
  let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(2)));

  let req = format!(
    "GET {} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
    path, port
  );
  if let Err(e) = stream.write_all(req.as_bytes()) {
    return HttpProbeResult {
      ok: false,
      status_line: None,
      body: None,
      error: Some(format!("write failed: {e}")),
    };
  }

  let mut buf = Vec::new();
  if let Err(e) = stream.read_to_end(&mut buf) {
    return HttpProbeResult {
      ok: false,
      status_line: None,
      body: None,
      error: Some(format!("read failed: {e}")),
    };
  }

  let text = String::from_utf8_lossy(&buf).to_string();
  let mut lines = text.lines();
  let status_line = lines.next().map(|s| s.to_string());

  let body = match text.split_once("\r\n\r\n") {
    Some((_, b)) => Some(b.to_string()),
    None => None,
  };

  let ok = status_line.as_deref().unwrap_or("").contains(" 200 ");
  HttpProbeResult {
    ok,
    status_line,
    body,
    error: None,
  }
}

#[derive(Debug, Clone, Serialize)]
struct HttpRequestResult {
  ok: bool,
  status: Option<u16>,
  status_line: Option<String>,
  body: Option<String>,
  error: Option<String>,
}

#[tauri::command]
async fn http_request_localhost(port: u16, method: String, path: String, body: Option<String>) -> HttpRequestResult {
  match tauri::async_runtime::spawn_blocking(move || http_request_localhost_impl(port, method, path, body)).await {
    Ok(v) => v,
    Err(e) => HttpRequestResult {
      ok: false,
      status: None,
      status_line: None,
      body: None,
      error: Some(format!("http_request_localhost task failed: {e}")),
    },
  }
}

fn http_request_localhost_impl(port: u16, method: String, path: String, body: Option<String>) -> HttpRequestResult {
  let method = method.to_uppercase();
  if method != "GET" && method != "POST" {
    return HttpRequestResult {
      ok: false,
      status: None,
      status_line: None,
      body: None,
      error: Some("Unsupported method (use GET or POST).".to_string()),
    };
  }

  let addr = format!("127.0.0.1:{port}");
  let mut stream = match TcpStream::connect(addr) {
    Ok(s) => s,
    Err(e) => {
      return HttpRequestResult {
        ok: false,
        status: None,
        status_line: None,
        body: None,
        error: Some(format!("connect failed: {e}")),
      }
    }
  };

  let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
  let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(3)));

  let body_bytes = body.unwrap_or_default().into_bytes();
  let mut req = format!(
    "{} {} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n",
    method, path, port
  );
  if method == "POST" {
    req.push_str("Content-Type: application/json; charset=utf-8\r\n");
    req.push_str(&format!("Content-Length: {}\r\n", body_bytes.len()));
  }
  req.push_str("\r\n");

  if let Err(e) = stream.write_all(req.as_bytes()) {
    return HttpRequestResult {
      ok: false,
      status: None,
      status_line: None,
      body: None,
      error: Some(format!("write failed: {e}")),
    };
  }
  if method == "POST" && !body_bytes.is_empty() {
    if let Err(e) = stream.write_all(&body_bytes) {
      return HttpRequestResult {
        ok: false,
        status: None,
        status_line: None,
        body: None,
        error: Some(format!("write body failed: {e}")),
      };
    }
  }

  let mut buf = Vec::new();
  if let Err(e) = stream.read_to_end(&mut buf) {
    return HttpRequestResult {
      ok: false,
      status: None,
      status_line: None,
      body: None,
      error: Some(format!("read failed: {e}")),
    };
  }

  let text = String::from_utf8_lossy(&buf).to_string();
  let status_line = text.lines().next().map(|s| s.to_string());
  let status = status_line
    .as_deref()
    .and_then(|l| l.split_whitespace().nth(1))
    .and_then(|c| c.parse::<u16>().ok());

  let body = match text.split_once("\r\n\r\n") {
    Some((_, b)) => Some(b.to_string()),
    None => None,
  };

  let ok = status.map(|s| (200..300).contains(&s)).unwrap_or(false);
  HttpRequestResult {
    ok,
    status,
    status_line,
    body,
    error: None,
  }
}

fn resolve_helper_apk_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
  if let Ok(p) = std::env::var("PHONE_TRANSFER_HELPER_APK") {
    let pb = std::path::PathBuf::from(p);
    if pb.exists() {
      return Ok(pb);
    }
    return Err(format!("PHONE_TRANSFER_HELPER_APK points to a missing file: {}", pb.display()));
  }

  let resource_dir = app
    .path()
    .resource_dir()
    .map_err(|_| "Failed to resolve resource dir.".to_string())?;

  let bundled = resource_dir.join("helper").join("phone-transfer-helper.apk");
  if bundled.exists() {
    return Ok(bundled);
  }

  Err(format!(
    "Helper APK not found. Set PHONE_TRANSFER_HELPER_APK to an APK path for dev, or bundle it at: {}",
    bundled.display()
  ))
}

#[tauri::command]
async fn helper_install(app: tauri::AppHandle, serial: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || helper_install_impl(app, serial))
    .await
    .map_err(|e| format!("helper_install task failed: {e}"))?
}

fn helper_install_impl(app: tauri::AppHandle, serial: String) -> Result<(), String> {
  let apk_path = resolve_helper_apk_path(&app)?;
  adb_install_apk_impl(app, serial, apk_path.display().to_string())
}

#[tauri::command]
async fn dialog_pick_folder() -> Option<String> {
  match tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().pick_folder()).await {
    Ok(v) => v.map(|p| p.display().to_string()),
    Err(_) => None,
  }
}

#[tauri::command]
async fn fs_read_text(path: String) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || fs::read_to_string(&path).map_err(|e| format!("Failed to read {path}: {e}")))
    .await
    .map_err(|e| format!("fs_read_text task failed: {e}"))?
}

#[tauri::command]
async fn fs_write_text(path: String, content: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    if let Some(parent) = Path::new(&path).parent() {
      fs::create_dir_all(parent).map_err(|e| format!("Failed to create folder {}: {e}", parent.display()))?;
    }
    fs::write(&path, content).map_err(|e| format!("Failed to write {path}: {e}"))?;
    Ok(())
  })
  .await
  .map_err(|e| format!("fs_write_text task failed: {e}"))?
}

#[tauri::command]
async fn fs_mkdir_all(path: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || fs::create_dir_all(&path).map_err(|e| format!("Failed to create folder {path}: {e}")))
    .await
    .map_err(|e| format!("fs_mkdir_all task failed: {e}"))?
}

#[tauri::command]
async fn fs_exists(path: String) -> bool {
  Path::new(&path).exists()
}

#[tauri::command]
async fn fs_temp_dir() -> String {
  std::env::temp_dir().display().to_string()
}

fn main() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![
      adb_scan,
      adb_install_apk,
      adb_start_activity,
      adb_start_foreground_service,
      adb_forward,
      adb_forward_list,
      adb_logcat,
      adb_exec_out_run_as_cat,
      adb_shell,
      adb_pull,
      adb_push,
      adb_pm_grant_permissions,
      http_probe_localhost,
      http_request_localhost,
      helper_install,
      dialog_pick_folder,
      fs_read_text,
      fs_write_text,
      fs_mkdir_all,
      fs_exists,
      fs_temp_dir
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
