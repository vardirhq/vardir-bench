use crate::process_utils::{first_non_empty_line, normalize_command_output, redact_secret, run_command_timeout, run_command_timeout_with_env};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize)]
pub struct IosToolStatus {
  pub name: String,
  pub present: bool,
  pub version: Option<String>,
  pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosBackendStatus {
  pub ready: bool,
  pub tools: Vec<IosToolStatus>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosDeviceReadiness {
  pub connected: bool,
  pub unlocked: bool,
  pub trusted: bool,
  pub paired: bool,
  pub passcode_required: bool,
  pub trust_prompt_pending: bool,
  pub pair_record_missing: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosDevice {
  pub udid: String,
  pub name: Option<String>,
  pub model_identifier: Option<String>,
  pub product_type: Option<String>,
  pub ios_version: Option<String>,
  pub mode: String,
  pub state: String,
  pub readiness: IosDeviceReadiness,
  pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosScanResult {
  pub devices: Vec<IosDevice>,
  pub error: Option<String>,
  pub raw_list_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosPairResult {
  pub ok: bool,
  pub state: String,
  pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosFirmwareStage {
  pub stage: String,
  pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosFirmwareResult {
  pub ok: bool,
  pub operation: String,
  pub state: String,
  pub detail: Option<String>,
  pub stages: Vec<IosFirmwareStage>,
  pub raw_output: Option<String>,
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
pub struct IosBackupResult {
  pub ok: bool,
  pub state: String,
  pub detail: Option<String>,
  pub backup_path: Option<String>,
  pub metadata_path: Option<String>,
  pub stages: Vec<IosFirmwareStage>,
  pub raw_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosRestoreResult {
  pub ok: bool,
  pub state: String,
  pub detail: Option<String>,
  pub backup_path: Option<String>,
  pub stages: Vec<IosFirmwareStage>,
  pub raw_output: Option<String>,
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

pub fn ios_version_is_newer(source: &str, target: &str) -> bool {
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

pub fn ios_product_family(product_type: &str) -> String {
  product_type
    .chars()
    .take_while(|c| c.is_ascii_alphabetic())
    .collect::<String>()
}

pub fn parse_idevicebackup2_stage(line: &str) -> Option<IosFirmwareStage> {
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
pub async fn ios_backup_to_disk(udid: String, output_root: String, encrypted: bool, password: Option<String>) -> IosBackupResult {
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
pub async fn ios_restore_from_backup(udid: String, backup_path: String, password: Option<String>) -> IosRestoreResult {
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

pub fn classify_ios_readiness(detail: &str) -> (String, IosDeviceReadiness) {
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

pub fn detect_ios_mode_from_detail(detail: &str) -> String {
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
pub async fn ios_backend_status() -> IosBackendStatus {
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
pub async fn ios_scan() -> IosScanResult {
  match tauri::async_runtime::spawn_blocking(ios_scan_impl).await {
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
pub async fn ios_pair(udid: String) -> IosPairResult {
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

pub fn parse_idevicerestore_stage(line: &str) -> Option<IosFirmwareStage> {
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
pub async fn ios_firmware_update(udid: String) -> IosFirmwareResult {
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
pub async fn ios_firmware_restore(udid: String) -> IosFirmwareResult {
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
