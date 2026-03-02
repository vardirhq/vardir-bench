#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use sha2::{Digest, Sha256};
use base64::Engine as _;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::process::Command;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

#[derive(Debug, Clone, Serialize)]
struct AdbDevice {
  serial: String,
  state: String,
  model: Option<String>,
  android_version: Option<String>,
  android_sdk_int: Option<u32>,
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

#[derive(Debug, Clone, Serialize)]
struct IosToolStatus {
  name: String,
  present: bool,
  version: Option<String>,
  error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct IosBackendStatus {
  ready: bool,
  tools: Vec<IosToolStatus>,
}

#[derive(Debug, Clone, Serialize)]
struct IosDeviceReadiness {
  connected: bool,
  unlocked: bool,
  trusted: bool,
  paired: bool,
  passcode_required: bool,
  trust_prompt_pending: bool,
  pair_record_missing: bool,
}

#[derive(Debug, Clone, Serialize)]
struct IosDevice {
  udid: String,
  name: Option<String>,
  model_identifier: Option<String>,
  product_type: Option<String>,
  ios_version: Option<String>,
  mode: String,
  state: String,
  readiness: IosDeviceReadiness,
  detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct IosScanResult {
  devices: Vec<IosDevice>,
  error: Option<String>,
  raw_list_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct IosPairResult {
  ok: bool,
  state: String,
  detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct IosFirmwareStage {
  stage: String,
  message: String,
}

#[derive(Debug, Clone, Serialize)]
struct IosFirmwareResult {
  ok: bool,
  operation: String,
  state: String,
  detail: Option<String>,
  stages: Vec<IosFirmwareStage>,
  raw_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct IosBackupMeta {
  source_udid: String,
  source_name: Option<String>,
  source_model_identifier: Option<String>,
  source_product_type: Option<String>,
  source_ios_version: Option<String>,
  encrypted: bool,
  tool_versions: Vec<IosToolStatus>,
  started_at_unix_sec: u64,
  completed_at_unix_sec: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
struct IosBackupResult {
  ok: bool,
  state: String,
  detail: Option<String>,
  backup_path: Option<String>,
  metadata_path: Option<String>,
  stages: Vec<IosFirmwareStage>,
  raw_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct IosRestoreResult {
  ok: bool,
  state: String,
  detail: Option<String>,
  backup_path: Option<String>,
  stages: Vec<IosFirmwareStage>,
  raw_output: Option<String>,
}

fn run_command_timeout(program: &str, args: &[&str], timeout_secs: u64) -> Result<std::process::Output, String> {
  run_command_timeout_with_env(program, args, timeout_secs, &[])
}

fn run_command_timeout_with_env(
  program: &str,
  args: &[&str],
  timeout_secs: u64,
  envs: &[(&str, &str)],
) -> Result<std::process::Output, String> {
  let mut timeout_cmd = Command::new("timeout");
  timeout_cmd
    .arg(format!("{timeout_secs}s"))
    .arg(program)
    .args(args);
  for (key, value) in envs {
    timeout_cmd.env(key, value);
  }
  let output = timeout_cmd.output();

  match output {
    Ok(v) => {
      if v.status.code() == Some(124) {
        Err(format!("Command timed out after {timeout_secs}s: {program} {}", args.join(" ")))
      } else {
        Ok(v)
      }
    }
    Err(e) if e.kind() == ErrorKind::NotFound => {
      let mut cmd = Command::new(program);
      cmd.args(args);
      for (key, value) in envs {
        cmd.env(key, value);
      }
      cmd.output().map_err(|err| format!("Failed to run {program}: {err}"))
    }
    Err(e) => Err(format!("Failed to run timeout: {e}")),
  }
}

fn now_unix_sec() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_secs())
    .unwrap_or(0)
}

fn ios_tool_versions_for_meta() -> Vec<IosToolStatus> {
  vec![
    ios_tool_status("idevice_id"),
    ios_tool_status("ideviceinfo"),
    ios_tool_status("idevicebackup2"),
    ios_tool_status("idevicerestore"),
  ]
}

fn parse_ios_version_segments(v: &str) -> Vec<u32> {
  v.split('.')
    .filter_map(|p| p.trim().parse::<u32>().ok())
    .collect()
}

fn ios_version_is_newer(source: &str, target: &str) -> bool {
  let a = parse_ios_version_segments(source);
  let b = parse_ios_version_segments(target);
  let max_len = a.len().max(b.len());
  for i in 0..max_len {
    let av = *a.get(i).unwrap_or(&0);
    let bv = *b.get(i).unwrap_or(&0);
    if av > bv {
      return true;
    }
    if av < bv {
      return false;
    }
  }
  false
}

fn backup_content_dir(path: &Path) -> Result<PathBuf, String> {
  let has_manifest = path.join("Manifest.plist").exists()
    || path.join("Status.plist").exists()
    || path.join("Info.plist").exists();
  if has_manifest {
    return Ok(path.to_path_buf());
  }

  let entries = fs::read_dir(path).map_err(|e| format!("Failed to read backup folder {}: {e}", path.display()))?;
  for entry in entries {
    let entry = entry.map_err(|e| format!("Failed to read backup folder entry: {e}"))?;
    let child = entry.path();
    if !child.is_dir() {
      continue;
    }
    let child_has_manifest = child.join("Manifest.plist").exists()
      || child.join("Status.plist").exists()
      || child.join("Info.plist").exists();
    if child_has_manifest {
      return Ok(child);
    }
  }

  Err("Backup folder does not contain expected iOS backup manifests (Status.plist / Manifest.plist / Info.plist).".to_string())
}

fn write_ios_backup_meta(path: &Path, meta: &IosBackupMeta) -> Result<PathBuf, String> {
  let meta_path = path.join("ios_backup_meta.json");
  let json = serde_json::to_string_pretty(meta).map_err(|e| format!("Failed to serialize iOS backup metadata: {e}"))?;
  fs::write(&meta_path, json).map_err(|e| format!("Failed to write iOS backup metadata {}: {e}", meta_path.display()))?;
  Ok(meta_path)
}

fn read_ios_backup_meta(path: &Path) -> Option<IosBackupMetaForRead> {
  let meta_path = path.join("ios_backup_meta.json");
  let text = fs::read_to_string(meta_path).ok()?;
  serde_json::from_str::<IosBackupMetaForRead>(&text).ok()
}

#[derive(Debug, Clone, serde::Deserialize)]
struct IosBackupMetaForRead {
  source_product_type: Option<String>,
  source_ios_version: Option<String>,
}

fn ios_product_family(product_type: &str) -> String {
  product_type
    .chars()
    .take_while(|c| c.is_ascii_alphabetic())
    .collect::<String>()
}

fn normalize_command_output(stdout: &[u8], stderr: &[u8]) -> String {
  let out = String::from_utf8_lossy(stdout).to_string();
  let err = String::from_utf8_lossy(stderr).to_string();
  if err.trim().is_empty() {
    out
  } else if out.trim().is_empty() {
    err
  } else {
    format!("{out}\n{err}")
  }
}

fn redact_secret(text: &str, secret: &str) -> String {
  if secret.trim().is_empty() {
    return text.to_string();
  }
  text.replace(secret, "[REDACTED]")
}

fn parse_idevicebackup2_stage(line: &str) -> Option<IosFirmwareStage> {
  let l = line.trim();
  if l.is_empty() {
    return None;
  }
  let lower = l.to_lowercase();
  let stage = if lower.contains("starting backup") || lower.contains("backup started") {
    "starting_backup"
  } else if lower.contains("preparing") {
    "preparing"
  } else if lower.contains("copying") || lower.contains("transferring") || lower.contains("receiving") {
    "copying_data"
  } else if lower.contains("verifying") || lower.contains("validation") {
    "verifying"
  } else if lower.contains("backup successful") || lower.contains("backup completed") {
    "backup_completed"
  } else if lower.contains("starting restore") || lower.contains("restore started") {
    "starting_restore"
  } else if lower.contains("restoring") || lower.contains("recovering") {
    "restoring_data"
  } else if lower.contains("restore successful") || lower.contains("restore completed") {
    "restore_completed"
  } else {
    return None;
  };

  Some(IosFirmwareStage {
    stage: stage.to_string(),
    message: l.to_string(),
  })
}

fn collect_idevicebackup2_stages(raw_output: &str) -> Vec<IosFirmwareStage> {
  let mut stages: Vec<IosFirmwareStage> = vec![];
  let mut last_stage = String::new();
  for line in raw_output.lines() {
    if let Some(stage) = parse_idevicebackup2_stage(line) {
      if stage.stage != last_stage {
        last_stage = stage.stage.clone();
        stages.push(stage);
      }
    }
  }
  stages
}

fn classify_ios_backup_restore_error(raw_output: &str) -> String {
  let lower = raw_output.to_lowercase();
  if lower.contains("passcode") || lower.contains("locked") {
    "locked".to_string()
  } else if lower.contains("not trusted") || lower.contains("trust") {
    "not_trusted".to_string()
  } else if lower.contains("pair record") || lower.contains("invalid hostid") {
    "pair_record_missing".to_string()
  } else if lower.contains("usbmuxd") || lower.contains("lockdown") || lower.contains("connection") {
    "connection_error".to_string()
  } else {
    "failed".to_string()
  }
}

fn ios_backup_impl(udid: String, output_root: String, encrypted: bool, password: Option<String>) -> IosBackupResult {
  let started = now_unix_sec();
  let backup_dir = Path::new(&output_root).join(&udid).join(format!("{started}"));
  if let Err(e) = fs::create_dir_all(&backup_dir) {
    return IosBackupResult {
      ok: false,
      state: "error".to_string(),
      detail: Some(format!("Failed to create backup folder {}: {e}", backup_dir.display())),
      backup_path: None,
      metadata_path: None,
      stages: vec![],
      raw_output: None,
    };
  }

  let mut args: Vec<&str> = vec!["-u", &udid, "backup", "--full"];
  args.push(backup_dir.as_os_str().to_str().unwrap_or(""));

  let pw_value = password.unwrap_or_default();
  if encrypted && pw_value.trim().len() < 8 {
    return IosBackupResult {
      ok: false,
      state: "password_required".to_string(),
      detail: Some("Encrypted iOS backup requires a passphrase with at least 8 characters.".to_string()),
      backup_path: Some(backup_dir.display().to_string()),
      metadata_path: None,
      stages: vec![],
      raw_output: None,
    };
  }
  let mut envs: Vec<(&str, &str)> = vec![];
  if encrypted && !pw_value.is_empty() {
    // Some libimobiledevice builds read BACKUP_PASSWORD for encrypted backup/restore prompts.
    envs.push(("BACKUP_PASSWORD", pw_value.as_str()));
  }
  let out = match run_command_timeout_with_env("idevicebackup2", &args, 2 * 60 * 60, &envs) {
    Ok(v) => v,
    Err(e) => {
      return IosBackupResult {
        ok: false,
        state: "error".to_string(),
        detail: Some(e),
        backup_path: Some(backup_dir.display().to_string()),
        metadata_path: None,
        stages: vec![],
        raw_output: None,
      }
    }
  };

  let raw_output = redact_secret(&normalize_command_output(&out.stdout, &out.stderr), &pw_value);
  let stages = collect_idevicebackup2_stages(&raw_output);
  if !out.status.success() {
    return IosBackupResult {
      ok: false,
      state: classify_ios_backup_restore_error(&raw_output),
      detail: first_non_empty_line(&raw_output),
      backup_path: Some(backup_dir.display().to_string()),
      metadata_path: None,
      stages,
      raw_output: Some(raw_output),
    };
  }

  let content_dir = match backup_content_dir(&backup_dir) {
    Ok(v) => v,
    Err(e) => {
      return IosBackupResult {
        ok: false,
        state: "verify_failed".to_string(),
        detail: Some(format!("Backup finished, but validation failed: {e}")),
        backup_path: Some(backup_dir.display().to_string()),
        metadata_path: None,
        stages,
        raw_output: Some(raw_output),
      }
    }
  };

  let meta = IosBackupMeta {
    source_udid: udid.clone(),
    source_name: ios_device_info(&udid, "DeviceName").ok(),
    source_model_identifier: ios_device_info(&udid, "HardwareModel").ok(),
    source_product_type: ios_device_info(&udid, "ProductType").ok(),
    source_ios_version: ios_device_info(&udid, "ProductVersion").ok(),
    encrypted,
    tool_versions: ios_tool_versions_for_meta(),
    started_at_unix_sec: started,
    completed_at_unix_sec: Some(now_unix_sec()),
  };
  let meta_path = match write_ios_backup_meta(&content_dir, &meta) {
    Ok(v) => Some(v.display().to_string()),
    Err(e) => {
      return IosBackupResult {
        ok: false,
        state: "metadata_write_failed".to_string(),
        detail: Some(e),
        backup_path: Some(content_dir.display().to_string()),
        metadata_path: None,
        stages,
        raw_output: Some(raw_output),
      }
    }
  };

  IosBackupResult {
    ok: true,
    state: "completed".to_string(),
    detail: Some("Backup completed and validated.".to_string()),
    backup_path: Some(content_dir.display().to_string()),
    metadata_path: meta_path,
    stages,
    raw_output: Some(raw_output),
  }
}

fn ios_restore_impl(udid: String, backup_path: String, password: Option<String>) -> IosRestoreResult {
  let path = Path::new(&backup_path);
  if !path.exists() {
    return IosRestoreResult {
      ok: false,
      state: "invalid_backup_path".to_string(),
      detail: Some(format!("Backup path not found: {}", path.display())),
      backup_path: None,
      stages: vec![],
      raw_output: None,
    };
  }

  let content_dir = match backup_content_dir(path) {
    Ok(v) => v,
    Err(e) => {
      return IosRestoreResult {
        ok: false,
        state: "invalid_backup_path".to_string(),
        detail: Some(e),
        backup_path: None,
        stages: vec![],
        raw_output: None,
      }
    }
  };

  if let Some(meta) = read_ios_backup_meta(&content_dir) {
    if let (Some(source_product_type), Ok(target_product_type)) = (meta.source_product_type, ios_device_info(&udid, "ProductType")) {
      let source_family = ios_product_family(&source_product_type);
      let target_family = ios_product_family(&target_product_type);
      if !source_family.is_empty() && !target_family.is_empty() && source_family != target_family {
        return IosRestoreResult {
          ok: false,
          state: "device_incompatible".to_string(),
          detail: Some(format!(
            "Backup source device type {source_product_type} is incompatible with target device type {target_product_type}."
          )),
          backup_path: Some(content_dir.display().to_string()),
          stages: vec![],
          raw_output: None,
        };
      }
    }
    if let (Some(source_ios), Ok(target_ios)) = (meta.source_ios_version, ios_device_info(&udid, "ProductVersion")) {
      if ios_version_is_newer(&source_ios, &target_ios) {
        return IosRestoreResult {
          ok: false,
          state: "ios_version_incompatible".to_string(),
          detail: Some(format!(
            "Backup iOS version {source_ios} is newer than target iOS version {target_ios}. Update target device first."
          )),
          backup_path: Some(content_dir.display().to_string()),
          stages: vec![],
          raw_output: None,
        };
      }
    }
  }

  let mut args: Vec<&str> = vec!["-u", &udid, "restore"];
  args.push(content_dir.as_os_str().to_str().unwrap_or(""));

  let pw_value = password.unwrap_or_default();
  let mut envs: Vec<(&str, &str)> = vec![];
  if !pw_value.is_empty() {
    envs.push(("BACKUP_PASSWORD", pw_value.as_str()));
  }

  let out = match run_command_timeout_with_env("idevicebackup2", &args, 3 * 60 * 60, &envs) {
    Ok(v) => v,
    Err(e) => {
      return IosRestoreResult {
        ok: false,
        state: "error".to_string(),
        detail: Some(e),
        backup_path: Some(content_dir.display().to_string()),
        stages: vec![],
        raw_output: None,
      }
    }
  };

  let raw_output = redact_secret(&normalize_command_output(&out.stdout, &out.stderr), &pw_value);
  let stages = collect_idevicebackup2_stages(&raw_output);
  if out.status.success() {
    return IosRestoreResult {
      ok: true,
      state: "completed".to_string(),
      detail: Some("Restore completed.".to_string()),
      backup_path: Some(content_dir.display().to_string()),
      stages,
      raw_output: Some(raw_output),
    };
  }

  IosRestoreResult {
    ok: false,
    state: classify_ios_backup_restore_error(&raw_output),
    detail: first_non_empty_line(&raw_output),
    backup_path: Some(content_dir.display().to_string()),
    stages,
    raw_output: Some(raw_output),
  }
}

#[tauri::command]
async fn ios_backup_to_disk(udid: String, output_root: String, encrypted: bool, password: Option<String>) -> IosBackupResult {
  match tauri::async_runtime::spawn_blocking(move || ios_backup_impl(udid, output_root, encrypted, password)).await {
    Ok(v) => v,
    Err(e) => IosBackupResult {
      ok: false,
      state: "error".to_string(),
      detail: Some(format!("ios_backup_to_disk task failed: {e}")),
      backup_path: None,
      metadata_path: None,
      stages: vec![],
      raw_output: None,
    },
  }
}

#[tauri::command]
async fn ios_restore_from_backup(udid: String, backup_path: String, password: Option<String>) -> IosRestoreResult {
  match tauri::async_runtime::spawn_blocking(move || ios_restore_impl(udid, backup_path, password)).await {
    Ok(v) => v,
    Err(e) => IosRestoreResult {
      ok: false,
      state: "error".to_string(),
      detail: Some(format!("ios_restore_from_backup task failed: {e}")),
      backup_path: None,
      stages: vec![],
      raw_output: None,
    },
  }
}

fn first_non_empty_line(text: &str) -> Option<String> {
  text
    .lines()
    .map(|l| l.trim())
    .find(|l| !l.is_empty())
    .map(|s| s.to_string())
}

fn classify_ios_readiness(detail: &str) -> (String, IosDeviceReadiness) {
  let lower = detail.to_lowercase();
  let mut readiness = IosDeviceReadiness {
    connected: true,
    unlocked: true,
    trusted: true,
    paired: true,
    passcode_required: false,
    trust_prompt_pending: false,
    pair_record_missing: false,
  };

  if lower.contains("passcode") || lower.contains("locked") {
    readiness.unlocked = false;
    readiness.trusted = false;
    readiness.paired = false;
    readiness.passcode_required = true;
    return ("locked".to_string(), readiness);
  }

  if lower.contains("invalid hostid") || lower.contains("pair record") {
    readiness.trusted = false;
    readiness.paired = false;
    readiness.pair_record_missing = true;
    return ("pair_record_missing".to_string(), readiness);
  }

  if lower.contains("trust") || lower.contains("not trusted") {
    readiness.trusted = false;
    readiness.paired = false;
    readiness.trust_prompt_pending = true;
    return ("not_trusted".to_string(), readiness);
  }

  if lower.contains("lockdownd") || lower.contains("connection refused") || lower.contains("no device found") {
    readiness.connected = false;
    readiness.unlocked = false;
    readiness.trusted = false;
    readiness.paired = false;
    return ("connection_error".to_string(), readiness);
  }

  readiness.unlocked = false;
  readiness.trusted = false;
  readiness.paired = false;
  ("unknown_error".to_string(), readiness)
}

fn detect_ios_mode_from_detail(detail: &str) -> String {
  let lower = detail.to_lowercase();
  if lower.contains("dfu") {
    return "dfu".to_string();
  }
  if lower.contains("recovery") {
    return "recovery".to_string();
  }
  "unknown".to_string()
}

fn ios_tool_status(name: &str) -> IosToolStatus {
  match run_command_timeout(name, &["--version"], 2) {
    Ok(out) => {
      let stdout = String::from_utf8_lossy(&out.stdout).to_string();
      let stderr = String::from_utf8_lossy(&out.stderr).to_string();
      let version = first_non_empty_line(&stdout).or_else(|| first_non_empty_line(&stderr));
      IosToolStatus {
        name: name.to_string(),
        present: out.status.success(),
        version,
        error: if out.status.success() {
          None
        } else {
          Some(if !stderr.trim().is_empty() {
            stderr.trim().to_string()
          } else {
            "version command failed".to_string()
          })
        },
      }
    }
    Err(e) => IosToolStatus {
      name: name.to_string(),
      present: false,
      version: None,
      error: Some(e),
    },
  }
}

fn ios_device_info(udid: &str, key: &str) -> Result<String, String> {
  let out = run_command_timeout("ideviceinfo", &["-u", udid, "-k", key], 5)?;
  if out.status.success() {
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
  } else {
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Err(if !stderr.is_empty() { stderr } else { stdout })
  }
}

#[tauri::command]
async fn ios_backend_status() -> IosBackendStatus {
  match tauri::async_runtime::spawn_blocking(move || {
    let usbmux = {
      let primary = ios_tool_status("usbmuxd");
      if primary.present {
        primary
      } else {
        let fallback = ios_tool_status("iproxy");
        if fallback.present {
          IosToolStatus {
            name: "usbmuxd".to_string(),
            present: true,
            version: fallback.version,
            error: None,
          }
        } else {
          primary
        }
      }
    };

    let tools = vec![
      usbmux,
      ios_tool_status("idevice_id"),
      ios_tool_status("ideviceinfo"),
      ios_tool_status("idevicebackup2"),
      ios_tool_status("idevicerestore"),
    ];
    let ready = tools.iter().all(|t| t.present);
    IosBackendStatus { ready, tools }
  })
  .await
  {
    Ok(v) => v,
    Err(e) => IosBackendStatus {
      ready: false,
      tools: vec![IosToolStatus {
        name: "ios_backend_status".to_string(),
        present: false,
        version: None,
        error: Some(format!("ios_backend_status task failed: {e}")),
      }],
    },
  }
}

#[tauri::command]
async fn ios_scan() -> IosScanResult {
  match tauri::async_runtime::spawn_blocking(move || ios_scan_impl()).await {
    Ok(v) => v,
    Err(e) => IosScanResult {
      devices: vec![],
      error: Some(format!("ios_scan task failed: {e}")),
      raw_list_output: None,
    },
  }
}

fn ios_scan_impl() -> IosScanResult {
  let list = match run_command_timeout("idevice_id", &["-l"], 4) {
    Ok(v) => v,
    Err(e) => {
      return IosScanResult {
        devices: vec![],
        error: Some(format!("iOS detection requires libimobiledevice tools. {e}")),
        raw_list_output: None,
      }
    }
  };

  if !list.status.success() {
    let stderr = String::from_utf8_lossy(&list.stderr).trim().to_string();
    let lower = stderr.to_lowercase();
    let mapped = if lower.contains("usbmuxd") || lower.contains("lockdown") {
      "iOS USB service (usbmuxd/lockdown) is unavailable. Start usbmuxd and reconnect the device.".to_string()
    } else if lower.contains("unable to retrieve device list") {
      "Unable to read iOS device list. Check: phone is unlocked, Trust prompt accepted, cable/USB port is stable, and usbmuxd service is running.".to_string()
    } else if lower.contains("no device found") || lower.contains("connection reset") || lower.contains("broken pipe") {
      "USB connection issue detected. Reconnect cable/port and avoid hubs.".to_string()
    } else {
      String::new()
    };
    return IosScanResult {
      devices: vec![],
      error: Some(if !mapped.is_empty() {
        mapped
      } else if stderr.is_empty() {
        "Failed to list iOS devices.".to_string()
      } else {
        stderr
      }),
      raw_list_output: Some(String::from_utf8_lossy(&list.stdout).to_string()),
    };
  }

  let raw = String::from_utf8_lossy(&list.stdout).to_string();
  let udids: Vec<String> = raw
    .lines()
    .map(|l| l.trim())
    .filter(|l| !l.is_empty())
    .map(|l| l.to_string())
    .collect();

  let mut devices: Vec<IosDevice> = vec![];
  for udid in udids {
    let name = ios_device_info(&udid, "DeviceName");
    match name {
      Ok(name_ok) => {
        let ios_version = ios_device_info(&udid, "ProductVersion").ok();
        let product_type = ios_device_info(&udid, "ProductType").ok();
        let model_identifier = ios_device_info(&udid, "HardwareModel").ok();
        devices.push(IosDevice {
          udid,
          name: Some(name_ok),
          model_identifier,
          product_type,
          ios_version,
          mode: "normal".to_string(),
          state: "ready".to_string(),
          readiness: IosDeviceReadiness {
            connected: true,
            unlocked: true,
            trusted: true,
            paired: true,
            passcode_required: false,
            trust_prompt_pending: false,
            pair_record_missing: false,
          },
          detail: None,
        });
      }
      Err(err_msg) => {
        let (state, readiness) = classify_ios_readiness(&err_msg);
        devices.push(IosDevice {
          udid,
          name: None,
          model_identifier: None,
          product_type: None,
          ios_version: None,
          mode: detect_ios_mode_from_detail(&err_msg),
          state,
          readiness,
          detail: Some(err_msg),
        });
      }
    }
  }

  IosScanResult {
    devices,
    error: None,
    raw_list_output: Some(raw),
  }
}

#[tauri::command]
async fn ios_pair(udid: String) -> IosPairResult {
  match tauri::async_runtime::spawn_blocking(move || ios_pair_impl(udid)).await {
    Ok(v) => v,
    Err(e) => IosPairResult {
      ok: false,
      state: "error".to_string(),
      detail: Some(format!("ios_pair task failed: {e}")),
    },
  }
}

fn ios_pair_impl(udid: String) -> IosPairResult {
  let out = match run_command_timeout("idevicepair", &["-u", &udid, "pair"], 10) {
    Ok(v) => v,
    Err(e) => {
      return IosPairResult {
        ok: false,
        state: "error".to_string(),
        detail: Some(e),
      }
    }
  };

  if out.status.success() {
    return IosPairResult {
      ok: true,
      state: "paired".to_string(),
      detail: first_non_empty_line(&String::from_utf8_lossy(&out.stdout)),
    };
  }

  let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
  let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
  let detail = if !stderr.is_empty() { stderr } else { stdout };
  let (state, _) = classify_ios_readiness(&detail);
  IosPairResult {
    ok: false,
    state,
    detail: Some(detail),
  }
}

fn parse_idevicerestore_stage(line: &str) -> Option<IosFirmwareStage> {
  let l = line.trim();
  if l.is_empty() {
    return None;
  }
  let lower = l.to_lowercase();
  let stage = if lower.contains("waiting for device") {
    "waiting_for_device"
  } else if lower.contains("enter recovery") || lower.contains("recovery mode") {
    "recovery_mode"
  } else if lower.contains("extracting") || lower.contains("personalized") || lower.contains("tss") {
    "preparing_firmware"
  } else if lower.contains("sending") || lower.contains("uploading") || lower.contains("ramdisk") {
    "sending_components"
  } else if lower.contains("flashing") || lower.contains("restoring") {
    "flashing"
  } else if lower.contains("verifying") {
    "verifying"
  } else if lower.contains("reboot") || lower.contains("boot") {
    "rebooting"
  } else if lower.contains("complete") || lower.contains("done") {
    "completed"
  } else {
    return None;
  };

  Some(IosFirmwareStage {
    stage: stage.to_string(),
    message: l.to_string(),
  })
}

fn run_idevicerestore(operation: &str, udid: String) -> IosFirmwareResult {
  let mut args: Vec<&str> = vec!["--udid", udid.as_str(), "--latest"];
  if operation == "update" {
    args.push("--update");
  } else {
    args.push("--erase");
  }

  let out = match run_command_timeout("idevicerestore", &args, 60 * 60) {
    Ok(v) => v,
    Err(e) => {
      return IosFirmwareResult {
        ok: false,
        operation: operation.to_string(),
        state: "error".to_string(),
        detail: Some(e),
        stages: vec![],
        raw_output: None,
      }
    }
  };

  let stdout = String::from_utf8_lossy(&out.stdout).to_string();
  let stderr = String::from_utf8_lossy(&out.stderr).to_string();
  let raw_output = if stderr.trim().is_empty() {
    stdout.clone()
  } else if stdout.trim().is_empty() {
    stderr.clone()
  } else {
    format!("{stdout}\n{stderr}")
  };

  let mut stages: Vec<IosFirmwareStage> = vec![];
  let mut last_stage = String::new();
  for line in raw_output.lines() {
    if let Some(stage) = parse_idevicerestore_stage(line) {
      if stage.stage != last_stage {
        last_stage = stage.stage.clone();
        stages.push(stage);
      }
    }
  }

  if out.status.success() {
    let reconnected = wait_for_ios_reconnect(&udid, 120);
    return IosFirmwareResult {
      ok: true,
      operation: operation.to_string(),
      state: if reconnected {
        "completed".to_string()
      } else {
        "completed_reconnect_pending".to_string()
      },
      detail: Some(match first_non_empty_line(&raw_output) {
        Some(v) if reconnected => v,
        Some(v) => format!("{v} (device reconnect not yet observed)"),
        None if reconnected => "Firmware operation completed.".to_string(),
        None => "Firmware operation completed, but reconnect was not observed yet.".to_string(),
      }),
      stages,
      raw_output: Some(raw_output),
    };
  }

  let lower = raw_output.to_lowercase();
  let state = if lower.contains("not trusted") || lower.contains("trust") {
    "not_trusted"
  } else if lower.contains("passcode") || lower.contains("locked") {
    "locked"
  } else if lower.contains("usbmuxd") || lower.contains("lockdown") || lower.contains("connection") {
    "connection_error"
  } else {
    "failed"
  };

  IosFirmwareResult {
    ok: false,
    operation: operation.to_string(),
    state: state.to_string(),
    detail: first_non_empty_line(&raw_output),
    stages,
    raw_output: Some(raw_output),
  }
}

fn wait_for_ios_reconnect(udid: &str, timeout_secs: u64) -> bool {
  let mut elapsed = 0u64;
  let sleep_step = 3u64;
  while elapsed < timeout_secs {
    if let Ok(out) = run_command_timeout("idevice_id", &["-l"], 4) {
      if out.status.success() {
        let list = String::from_utf8_lossy(&out.stdout);
        if list.lines().map(|l| l.trim()).any(|line| line == udid) {
          return true;
        }
      }
    }
    std::thread::sleep(std::time::Duration::from_secs(sleep_step));
    elapsed += sleep_step;
  }
  false
}

#[tauri::command]
async fn ios_firmware_update(udid: String) -> IosFirmwareResult {
  match tauri::async_runtime::spawn_blocking(move || run_idevicerestore("update", udid)).await {
    Ok(v) => v,
    Err(e) => IosFirmwareResult {
      ok: false,
      operation: "update".to_string(),
      state: "error".to_string(),
      detail: Some(format!("ios_firmware_update task failed: {e}")),
      stages: vec![],
      raw_output: None,
    },
  }
}

#[tauri::command]
async fn ios_firmware_restore(udid: String) -> IosFirmwareResult {
  match tauri::async_runtime::spawn_blocking(move || run_idevicerestore("restore", udid)).await {
    Ok(v) => v,
    Err(e) => IosFirmwareResult {
      ok: false,
      operation: "restore".to_string(),
      state: "error".to_string(),
      detail: Some(format!("ios_firmware_restore task failed: {e}")),
      stages: vec![],
      raw_output: None,
    },
  }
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
async fn fs_read_bytes_base64(path: String) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let bytes = fs::read(&path).map_err(|e| format!("Failed to read {path}: {e}"))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
  })
  .await
  .map_err(|e| format!("fs_read_bytes_base64 task failed: {e}"))?
}

#[tauri::command]
async fn fs_write_bytes_base64(path: String, content_b64: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    if let Some(parent) = Path::new(&path).parent() {
      fs::create_dir_all(parent).map_err(|e| format!("Failed to create folder {}: {e}", parent.display()))?;
    }
    let bytes = base64::engine::general_purpose::STANDARD
      .decode(content_b64.as_bytes())
      .map_err(|e| format!("Invalid base64 content: {e}"))?;
    fs::write(&path, bytes).map_err(|e| format!("Failed to write {path}: {e}"))?;
    Ok(())
  })
  .await
  .map_err(|e| format!("fs_write_bytes_base64 task failed: {e}"))?
}

#[tauri::command]
async fn fs_remove_file(path: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    fs::remove_file(&path).map_err(|e| format!("Failed to remove {path}: {e}"))?;
    Ok(())
  })
  .await
  .map_err(|e| format!("fs_remove_file task failed: {e}"))?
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

fn collect_files_recursive(path: &Path, out: &mut Vec<String>) -> Result<(), String> {
  let entries = fs::read_dir(path).map_err(|e| format!("Failed to read folder {}: {e}", path.display()))?;
  for entry in entries {
    let entry = entry.map_err(|e| format!("Failed to read dir entry in {}: {e}", path.display()))?;
    let p = entry.path();
    if p.is_dir() {
      collect_files_recursive(&p, out)?;
    } else if p.is_file() {
      out.push(p.display().to_string());
    }
  }
  Ok(())
}

fn sha256_hex(bytes: &[u8]) -> String {
  let hash = Sha256::digest(bytes);
  hash.iter().map(|b| format!("{b:02x}")).collect::<String>()
}

#[tauri::command]
async fn fs_list_files_recursive(path: String) -> Result<Vec<String>, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let p = Path::new(&path);
    if !p.exists() {
      return Err(format!("Path not found: {path}"));
    }
    if !p.is_dir() {
      return Err(format!("Path is not a directory: {path}"));
    }
    let mut out = Vec::<String>::new();
    collect_files_recursive(p, &mut out)?;
    out.sort();
    Ok(out)
  })
  .await
  .map_err(|e| format!("fs_list_files_recursive task failed: {e}"))?
}

#[tauri::command]
async fn fs_sha256(path: String) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let bytes = fs::read(&path).map_err(|e| format!("Failed to read {path}: {e}"))?;
    Ok(sha256_hex(&bytes))
  })
  .await
  .map_err(|e| format!("fs_sha256 task failed: {e}"))?
}

#[cfg(test)]
mod tests {
  use super::{
    classify_ios_readiness, collect_files_recursive, detect_ios_mode_from_detail, ios_product_family, ios_version_is_newer, parse_idevicebackup2_stage,
    parse_idevicerestore_stage, redact_secret, sha256_hex
  };
  use std::fs;
  use std::path::PathBuf;

  fn test_tmp_dir(name: &str) -> PathBuf {
    let base = std::env::temp_dir().join("phone-transfer-tests");
    let dir = base.join(format!("{}_{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create temp test dir");
    dir
  }

  #[test]
  fn sha256_hex_matches_expected_for_known_input() {
    let actual = sha256_hex(b"abc");
    assert_eq!(actual, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  }

  #[test]
  fn collect_files_recursive_returns_nested_files() {
    let dir = test_tmp_dir("collect_files_recursive");
    let nested = dir.join("nested");
    fs::create_dir_all(&nested).expect("create nested dir");
    let f1 = dir.join("a.txt");
    let f2 = nested.join("b.txt");
    fs::write(&f1, "one").expect("write file a");
    fs::write(&f2, "two").expect("write file b");

    let mut out = Vec::<String>::new();
    collect_files_recursive(&dir, &mut out).expect("collect files");
    out.sort();

    let expected1 = f1.display().to_string();
    let expected2 = f2.display().to_string();
    assert!(out.contains(&expected1), "missing {}", expected1);
    assert!(out.contains(&expected2), "missing {}", expected2);
  }

  #[test]
  fn classify_ios_readiness_handles_locked() {
    let (state, readiness) = classify_ios_readiness("ERROR: passcode required, device is locked");
    assert_eq!(state, "locked");
    assert!(readiness.passcode_required);
    assert!(!readiness.unlocked);
    assert!(!readiness.trusted);
  }

  #[test]
  fn classify_ios_readiness_handles_not_trusted() {
    let (state, readiness) = classify_ios_readiness("Device is not trusted. Please accept trust dialog.");
    assert_eq!(state, "not_trusted");
    assert!(readiness.trust_prompt_pending);
    assert!(!readiness.trusted);
    assert!(!readiness.paired);
  }

  #[test]
  fn detect_ios_mode_from_detail_handles_recovery_and_dfu() {
    assert_eq!(detect_ios_mode_from_detail("Device appears in recovery mode"), "recovery");
    assert_eq!(detect_ios_mode_from_detail("Found device in DFU mode"), "dfu");
    assert_eq!(detect_ios_mode_from_detail("random error"), "unknown");
  }

  #[test]
  fn parse_idevicerestore_stage_maps_known_lines() {
    let s1 = parse_idevicerestore_stage("waiting for device...");
    assert!(s1.is_some());
    assert_eq!(s1.unwrap().stage, "waiting_for_device");

    let s2 = parse_idevicerestore_stage("flashing firmware image");
    assert!(s2.is_some());
    assert_eq!(s2.unwrap().stage, "flashing");

    let s3 = parse_idevicerestore_stage("completed successfully");
    assert!(s3.is_some());
    assert_eq!(s3.unwrap().stage, "completed");
  }

  #[test]
  fn ios_version_compare_blocks_newer_backup_on_older_target() {
    assert!(ios_version_is_newer("18.3", "17.7"));
    assert!(!ios_version_is_newer("17.6.1", "17.6.1"));
    assert!(!ios_version_is_newer("16.4", "17.0"));
  }

  #[test]
  fn parse_idevicebackup2_stage_maps_known_lines() {
    let s1 = parse_idevicebackup2_stage("Starting backup");
    assert!(s1.is_some());
    assert_eq!(s1.unwrap().stage, "starting_backup");

    let s2 = parse_idevicebackup2_stage("Copying files");
    assert!(s2.is_some());
    assert_eq!(s2.unwrap().stage, "copying_data");
  }

  #[test]
  fn redact_secret_removes_passphrase() {
    let raw = "Backup failed with passphrase hunter2";
    let redacted = redact_secret(raw, "hunter2");
    assert!(!redacted.contains("hunter2"));
    assert!(redacted.contains("[REDACTED]"));
  }

  #[test]
  fn ios_product_family_extracts_expected_prefix() {
    assert_eq!(ios_product_family("iPhone15,3"), "iPhone");
    assert_eq!(ios_product_family("iPad14,5"), "iPad");
    assert_eq!(ios_product_family(""), "");
  }
}

fn main() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![
      adb_scan,
      ios_scan,
      ios_backend_status,
      ios_pair,
      ios_backup_to_disk,
      ios_restore_from_backup,
      ios_firmware_update,
      ios_firmware_restore,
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
      fs_read_bytes_base64,
      fs_write_bytes_base64,
      fs_remove_file,
      fs_mkdir_all,
      fs_exists,
      fs_temp_dir,
      fs_list_files_recursive,
      fs_sha256
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
