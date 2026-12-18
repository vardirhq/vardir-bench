use serde::Serialize;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::process::Command;
use tauri::Manager;

#[derive(Debug, Clone, Serialize)]
pub struct AdbDevice {
  pub serial: String,
  pub state: String,
  pub model: Option<String>,
  pub android_version: Option<String>,
  pub android_sdk_int: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdbScanResult {
  pub devices: Vec<AdbDevice>,
  pub error: Option<String>,
  pub adb_path: Option<String>,
  pub raw_devices_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdbGrantResult {
  pub permission: String,
  pub ok: bool,
  pub error: Option<String>,
}

fn resolve_adb_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
  if let Ok(p) = std::env::var("PHONE_TRANSFER_ADB") {
    let pb = std::path::PathBuf::from(p);
    if pb.exists() {
      return Ok(pb);
    }
  }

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

  Ok(std::path::PathBuf::from("adb"))
}

fn ensure_executable_copy(app: &tauri::AppHandle, adb_path: &std::path::Path) -> Result<std::path::PathBuf, String> {
  if adb_path == std::path::Path::new("adb") {
    return Ok(adb_path.to_path_buf());
  }

  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = fs::metadata(adb_path) {
      if meta.is_file() && (meta.permissions().mode() & 0o111) != 0 {
        return Ok(adb_path.to_path_buf());
      }
    }
  }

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
pub struct AdbRunner {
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

fn adb_serial_from_id(id: &str) -> &str {
  id.strip_prefix("adb:").unwrap_or(id)
}

#[tauri::command]
pub async fn adb_scan(app: tauri::AppHandle) -> AdbScanResult {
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
    if line.is_empty() || line.starts_with("List of devices attached") {
      continue;
    }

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

    let (model, android_version, android_sdk_int) = if state == "device" {
      let sdk_int = adb_getprop(&adb, serial, "ro.build.version.sdk")
        .and_then(|v| v.parse::<u32>().ok());
      (
        adb_getprop(&adb, serial, "ro.product.model"),
        adb_getprop(&adb, serial, "ro.build.version.release"),
        sdk_int,
      )
    } else {
      (None, None, None)
    };

    devices.push(AdbDevice {
      serial: serial.to_string(),
      state,
      model,
      android_version,
      android_sdk_int,
    });
  }

  AdbScanResult {
    devices,
    error: None,
    adb_path: Some(adb.adb_path.display().to_string()),
    raw_devices_output: Some(devices_out),
  }
}

#[tauri::command]
pub async fn adb_shell(app: tauri::AppHandle, serial: String, timeout_secs: u64, args: Vec<String>) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_shell_impl(app, serial, timeout_secs, args))
    .await
    .map_err(|e| format!("adb_shell task failed: {e}"))?
}

fn adb_shell_impl(app: tauri::AppHandle, serial: String, timeout_secs: u64, args: Vec<String>) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  let timeout_secs = timeout_secs.clamp(1, 60 * 60);
  let mut full: Vec<String> = vec!["-s".into(), serial, "shell".into()];
  full.extend(args);
  let refs: Vec<&str> = full.iter().map(|s| s.as_str()).collect();
  adb.run_timeout(timeout_secs, &refs)
}

#[tauri::command]
pub async fn adb_pull(app: tauri::AppHandle, serial: String, remote: String, local: String, timeout_secs: u64) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_pull_impl(app, serial, remote, local, timeout_secs))
    .await
    .map_err(|e| format!("adb_pull task failed: {e}"))?
}

fn adb_pull_impl(app: tauri::AppHandle, serial: String, remote: String, local: String, timeout_secs: u64) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  let timeout_secs = timeout_secs.clamp(1, 24 * 60 * 60);
  if let Some(parent) = Path::new(&local).parent() {
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create folder {}: {e}", parent.display()))?;
  }
  adb.run_timeout(timeout_secs, &["-s", &serial, "pull", &remote, &local])
}

#[tauri::command]
pub async fn adb_push(app: tauri::AppHandle, serial: String, local: String, remote: String, timeout_secs: u64) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_push_impl(app, serial, local, remote, timeout_secs))
    .await
    .map_err(|e| format!("adb_push task failed: {e}"))?
}

fn adb_push_impl(app: tauri::AppHandle, serial: String, local: String, remote: String, timeout_secs: u64) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  let timeout_secs = timeout_secs.clamp(1, 24 * 60 * 60);
  if !Path::new(&local).exists() {
    return Err(format!("Local path not found: {local}"));
  }
  adb.run_timeout(timeout_secs, &["-s", &serial, "push", &local, &remote])
}

#[tauri::command]
pub async fn adb_install_apk(app: tauri::AppHandle, serial: String, apk_path: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || adb_install_apk_impl(app, serial, apk_path))
    .await
    .map_err(|e| format!("adb_install_apk task failed: {e}"))?
}

pub fn adb_install_apk_impl(app: tauri::AppHandle, serial: String, apk_path: String) -> Result<(), String> {
  if !std::path::Path::new(&apk_path).exists() {
    return Err(format!("APK not found: {apk_path}"));
  }
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  adb.run(&["-s", &serial, "install", "-r", &apk_path])?;
  Ok(())
}

#[tauri::command]
pub async fn adb_start_activity(app: tauri::AppHandle, serial: String, component: String) -> Result<(), String> {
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
pub async fn adb_start_foreground_service(app: tauri::AppHandle, serial: String, component: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || adb_start_foreground_service_impl(app, serial, component))
    .await
    .map_err(|e| format!("adb_start_foreground_service task failed: {e}"))?
}

fn adb_start_foreground_service_impl(app: tauri::AppHandle, serial: String, component: String) -> Result<(), String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  match adb.run(&["-s", &serial, "shell", "am", "start-foreground-service", "-n", &component]) {
    Ok(_) => Ok(()),
    Err(_) => {
      adb.run(&["-s", &serial, "shell", "am", "startservice", "-n", &component])?;
      Ok(())
    }
  }
}

#[tauri::command]
pub async fn adb_forward(app: tauri::AppHandle, serial: String, local_port: u16, remote_port: u16) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || adb_forward_impl(app, serial, local_port, remote_port))
    .await
    .map_err(|e| format!("adb_forward task failed: {e}"))?
}

fn adb_forward_impl(app: tauri::AppHandle, serial: String, local_port: u16, remote_port: u16) -> Result<(), String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  adb.run(&["-s", &serial, "forward", &format!("tcp:{local_port}"), &format!("tcp:{remote_port}")])?;
  Ok(())
}

#[tauri::command]
pub async fn adb_forward_list(app: tauri::AppHandle, serial: String) -> Result<String, String> {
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
pub async fn adb_logcat(app: tauri::AppHandle, serial: String, filter: String, lines: u16) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_logcat_impl(app, serial, filter, lines))
    .await
    .map_err(|e| format!("adb_logcat task failed: {e}"))?
}

fn adb_logcat_impl(app: tauri::AppHandle, serial: String, filter: String, lines: u16) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  let lines = lines.clamp(1, 500);
  adb.run(&["-s", &serial, "logcat", "-d", "-t", &lines.to_string(), &filter])
}

#[tauri::command]
pub async fn adb_exec_out_run_as_cat(app: tauri::AppHandle, serial: String, package: String, rel_path: String) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || adb_exec_out_run_as_cat_impl(app, serial, package, rel_path))
    .await
    .map_err(|e| format!("adb_exec_out_run_as_cat task failed: {e}"))?
}

fn adb_exec_out_run_as_cat_impl(app: tauri::AppHandle, serial: String, package: String, rel_path: String) -> Result<String, String> {
  let adb = AdbRunner::new(&app)?;
  let serial = adb_serial_from_id(&serial).to_string();
  adb.run(&["-s", &serial, "exec-out", "run-as", &package, "cat", &rel_path])
}

#[tauri::command]
pub async fn adb_pm_grant_permissions(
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
