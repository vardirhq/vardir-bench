use crate::process_utils::{first_non_empty_line, normalize_command_output, redact_secret, run_command_timeout, run_command_timeout_with_env};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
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
  pub ecid: Option<String>,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum IosRestoreSelectorKind {
  Udid,
  Ecid,
}

#[derive(Debug, Clone)]
pub(crate) struct IosRestoreTarget {
  pub selector_kind: IosRestoreSelectorKind,
  pub udid: Option<String>,
  pub ecid: Option<String>,
}

#[derive(Debug, Default, Clone)]
pub(crate) struct IRecoveryDeviceProbe {
  pub ecid: Option<String>,
  pub mode: Option<String>,
  pub product_type: Option<String>,
  pub model_identifier: Option<String>,
  pub serial_number: Option<String>,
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
  pub outcome_code: String,
  pub detail: Option<String>,
  pub recovery_guidance: Option<String>,
  pub last_stage: Option<String>,
  pub preflight: Option<IosFirmwarePreflight>,
  pub artifact: Option<IosFirmwareArtifact>,
  pub stages: Vec<IosFirmwareStage>,
  pub raw_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosFirmwareArtifact {
  pub source: String,
  pub identifier: String,
  pub version: String,
  pub buildid: String,
  pub signed: bool,
  pub url: String,
  pub sha256: Option<String>,
  pub file_size_bytes: Option<u64>,
  pub local_path: Option<String>,
  pub cached: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosFirmwarePreflightCheck {
  pub key: String,
  pub label: String,
  pub ok: bool,
  pub severity: String,
  pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosFirmwarePreflight {
  pub ok: bool,
  pub blocking_reason: Option<String>,
  pub checks: Vec<IosFirmwarePreflightCheck>,
  pub operator_notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosFirmwarePrepareResult {
  pub ok: bool,
  pub detail: Option<String>,
  pub preflight: IosFirmwarePreflight,
  pub artifact: Option<IosFirmwareArtifact>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IosFirmwareArtifactPrepareResult {
  pub ok: bool,
  pub state: String,
  pub detail: Option<String>,
  pub artifact: Option<IosFirmwareArtifact>,
  pub stages: Vec<IosFirmwareStage>,
}

#[derive(Debug, Deserialize)]
struct IpswApiResponse {
  firmwares: Vec<IpswApiFirmware>,
}

#[derive(Debug, Clone, Deserialize)]
struct IpswApiFirmware {
  identifier: String,
  version: String,
  buildid: String,
  signed: bool,
  url: String,
  #[serde(default)]
  sha256sum: Option<String>,
  #[serde(default)]
  filesize: Option<u64>,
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

fn cache_root_dir() -> PathBuf {
  if let Ok(v) = std::env::var("XDG_CACHE_HOME") {
    return PathBuf::from(v).join("phone-transfer");
  }
  if let Ok(v) = std::env::var("HOME") {
    return PathBuf::from(v).join(".cache").join("phone-transfer");
  }
  std::env::temp_dir().join("phone-transfer-cache")
}

fn ios_restore_cache_dir() -> PathBuf {
  cache_root_dir().join("ios-firmware")
}

fn sanitize_fs_component(input: &str) -> String {
  input
    .chars()
    .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '_' })
    .collect()
}

pub(crate) fn normalize_ecid(input: &str) -> String {
  input
    .trim()
    .trim_start_matches("0x")
    .trim_start_matches("0X")
    .to_ascii_lowercase()
}

fn build_ecid_selector(ecid: &str) -> String {
  format!("ecid:{}", normalize_ecid(ecid))
}

pub(crate) fn parse_ios_restore_selector(input: &str) -> IosRestoreTarget {
  let trimmed = input.trim();
  if let Some(ecid) = trimmed.strip_prefix("ecid:") {
    let normalized = normalize_ecid(ecid);
    return IosRestoreTarget {
      selector_kind: IosRestoreSelectorKind::Ecid,
      udid: None,
      ecid: Some(normalized),
    };
  }

  IosRestoreTarget {
    selector_kind: IosRestoreSelectorKind::Udid,
    udid: Some(trimmed.to_string()),
    ecid: None,
  }
}

fn build_ios_restore_guidance(state: &str) -> String {
  match state {
    "preflight_failed" => "Fix the failed preflight checks before retrying. Do not begin a wipe restore under degraded conditions.".to_string(),
    "tool_missing" => "Install the required iOS tooling and curl on this Linux workstation, then rerun the preflight.".to_string(),
    "not_trusted" => "Unlock the iPhone, accept the Trust prompt, and pair the device again before retrying.".to_string(),
    "locked" => "Unlock the device and keep it awake until the restore flow starts.".to_string(),
    "device_not_found" | "connection_error" | "reconnect_timeout" => {
      "Reconnect the device directly to a stable USB port, avoid hubs, and retry once the phone is detected again.".to_string()
    }
    "unsupported_mode" => "Place the device in normal mode, recovery mode, or DFU mode before retrying the restore.".to_string(),
    "ipsw_resolution_failed" => "Retry the firmware preparation step when the network is stable. If this persists, verify the device identifier and IPSW source.".to_string(),
    "ipsw_download_failed" | "ipsw_integrity_failed" => {
      "Delete the cached IPSW if present, then retry on a stable network. Do not proceed with an unverified firmware image.".to_string()
    }
    "restore_failed" => "Review the advanced restore log, keep the device connected, and retry from recovery mode or DFU mode if needed.".to_string(),
    _ => "Use the advanced restore log and reconnect the device before retrying. If the state is unclear, move the phone to recovery mode and retry under supervision.".to_string(),
  }
}

fn ios_tool_versions_for_meta() -> Vec<IosToolStatus> {
  vec![
    ios_tool_status("idevice_id"),
    ios_tool_status("ideviceinfo"),
    ios_tool_status("idevicebackup2"),
    ios_tool_status("idevicerestore"),
  ]
}

fn ios_restore_tool_statuses() -> Vec<IosToolStatus> {
  vec![
    ios_tool_status("curl"),
    ios_tool_status("idevice_id"),
    ios_tool_status("ideviceinfo"),
    ios_tool_status("idevicerestore"),
    ios_tool_status("irecovery"),
  ]
}

fn compute_file_sha256(path: &Path) -> Result<String, String> {
  let mut file = fs::File::open(path).map_err(|e| format!("Failed to open {} for hashing: {e}", path.display()))?;
  let mut hasher = Sha256::new();
  let mut buf = [0u8; 64 * 1024];
  loop {
    let read = file.read(&mut buf).map_err(|e| format!("Failed to read {} for hashing: {e}", path.display()))?;
    if read == 0 {
      break;
    }
    hasher.update(&buf[..read]);
  }
  Ok(format!("{:x}", hasher.finalize()))
}

fn fetch_text_via_curl(url: &str, timeout_secs: u64) -> Result<String, String> {
  let args = ["-fsSL", url];
  let out = run_command_timeout("curl", &args, timeout_secs)?;
  if out.status.success() {
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
  } else {
    let raw = normalize_command_output(&out.stdout, &out.stderr);
    Err(first_non_empty_line(&raw).unwrap_or_else(|| format!("curl failed for {url}")))
  }
}

fn download_file_via_curl(url: &str, output_path: &Path, timeout_secs: u64) -> Result<(), String> {
  let output_owned = output_path.display().to_string();
  let args = ["-fL", "--continue-at", "-", "-o", output_owned.as_str(), url];
  let out = run_command_timeout("curl", &args, timeout_secs)?;
  if out.status.success() {
    Ok(())
  } else {
    let raw = normalize_command_output(&out.stdout, &out.stderr);
    Err(first_non_empty_line(&raw).unwrap_or_else(|| format!("curl download failed for {url}")))
  }
}

fn pick_latest_signed_firmware(firmwares: &[IpswApiFirmware]) -> Option<IpswApiFirmware> {
  let mut best: Option<IpswApiFirmware> = None;
  for fw in firmwares.iter().filter(|fw| fw.signed).cloned() {
    match &best {
      None => best = Some(fw),
      Some(current) => {
        if ios_version_is_newer(&fw.version, &current.version) {
          best = Some(fw);
        }
      }
    }
  }
  best
}

fn resolve_restore_artifact(product_type: &str) -> Result<IosFirmwareArtifact, String> {
  let api_url = format!("https://api.ipsw.me/v4/device/{product_type}?type=ipsw");
  let body = fetch_text_via_curl(&api_url, 30)?;
  let parsed: IpswApiResponse =
    serde_json::from_str(&body).map_err(|e| format!("Failed to parse IPSW metadata for {product_type}: {e}"))?;
  let selected = pick_latest_signed_firmware(&parsed.firmwares)
    .ok_or_else(|| format!("No signed IPSW firmware was found for {product_type}."))?;

  let cache_dir = ios_restore_cache_dir().join(sanitize_fs_component(product_type));
  let local_name = format!(
    "{}_{}_{}_Restore.ipsw",
    sanitize_fs_component(&selected.identifier),
    sanitize_fs_component(&selected.version),
    sanitize_fs_component(&selected.buildid)
  );
  let local_path = cache_dir.join(local_name);

  Ok(IosFirmwareArtifact {
    source: "ipsw.me".to_string(),
    identifier: selected.identifier,
    version: selected.version,
    buildid: selected.buildid,
    signed: selected.signed,
    url: selected.url,
    sha256: selected.sha256sum,
    file_size_bytes: selected.filesize,
    local_path: Some(local_path.display().to_string()),
    cached: false,
  })
}

fn ensure_restore_artifact_downloaded(artifact: &IosFirmwareArtifact) -> Result<IosFirmwareArtifact, String> {
  let local_path = PathBuf::from(
    artifact
      .local_path
      .as_ref()
      .ok_or_else(|| "Resolved IPSW artifact is missing a local cache path.".to_string())?,
  );
  if let Some(parent) = local_path.parent() {
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create IPSW cache directory {}: {e}", parent.display()))?;
  }

  if local_path.exists() {
    if let Some(expected) = artifact.sha256.as_ref() {
      let actual = compute_file_sha256(&local_path)?;
      if actual.eq_ignore_ascii_case(expected) {
        let mut cached = artifact.clone();
        cached.cached = true;
        return Ok(cached);
      }
      let _ = fs::remove_file(&local_path);
    } else {
      let mut cached = artifact.clone();
      cached.cached = true;
      return Ok(cached);
    }
  }

  download_file_via_curl(&artifact.url, &local_path, 60 * 60)?;
  let metadata = fs::metadata(&local_path).map_err(|e| format!("Failed to stat downloaded IPSW {}: {e}", local_path.display()))?;
  if metadata.len() == 0 {
    return Err("Downloaded IPSW is empty.".to_string());
  }
  if let Some(expected_size) = artifact.file_size_bytes {
    if metadata.len() != expected_size {
      return Err(format!(
        "Downloaded IPSW size mismatch: expected {expected_size} bytes, got {} bytes.",
        metadata.len()
      ));
    }
  }
  if let Some(expected) = artifact.sha256.as_ref() {
    let actual = compute_file_sha256(&local_path)?;
    if !actual.eq_ignore_ascii_case(expected) {
      return Err(format!(
        "Downloaded IPSW failed SHA-256 verification for {}.",
        local_path.display()
      ));
    }
  }

  let mut resolved = artifact.clone();
  resolved.cached = false;
  Ok(resolved)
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

pub(crate) fn parse_irecovery_query(raw: &str) -> Option<IRecoveryDeviceProbe> {
  let mut probe = IRecoveryDeviceProbe::default();
  for line in raw.lines() {
    let trimmed = line.trim();
    if trimmed.is_empty() {
      continue;
    }
    let (key, value) = match trimmed.split_once(':') {
      Some((key, value)) => (key.trim().to_ascii_uppercase(), value.trim().to_string()),
      None => continue,
    };
    if value.is_empty() {
      continue;
    }
    match key.as_str() {
      "ECID" => {
        let normalized = normalize_ecid(&value);
        if !normalized.is_empty() {
          probe.ecid = Some(normalized);
        }
      }
      "MODE" => probe.mode = Some(detect_ios_mode_from_detail(&value)),
      "PRODUCT" | "PRODUCT_TYPE" | "PRODUCTTYPE" => probe.product_type = Some(value),
      "MODEL" | "MODEL_IDENTIFIER" | "MODELIDENTIFIER" => probe.model_identifier = Some(value),
      "SRNM" | "SERIAL" | "SERIAL_NUMBER" | "SERIALNUMBER" => probe.serial_number = Some(value),
      _ => {}
    }
  }

  if probe.mode.is_none() {
    let mode = detect_ios_mode_from_detail(raw);
    if mode != "unknown" {
      probe.mode = Some(mode);
    }
  }

  if probe.ecid.is_none() && probe.mode.is_none() {
    return None;
  }
  Some(probe)
}

fn ios_scan_error_message(detail: &str) -> String {
  let lower = detail.to_lowercase();
  if lower.contains("usbmuxd") || lower.contains("lockdown") {
    "iOS USB service (usbmuxd/lockdown) is unavailable. Start usbmuxd and reconnect the device.".to_string()
  } else if lower.contains("unable to retrieve device list") {
    "Unable to read iOS device list. Check: phone is unlocked, Trust prompt accepted, cable/USB port is stable, and usbmuxd service is running.".to_string()
  } else if lower.contains("no device found") || lower.contains("connection reset") || lower.contains("broken pipe") {
    "USB connection issue detected. Reconnect cable/port and avoid hubs.".to_string()
  } else if detail.trim().is_empty() {
    "Failed to list iOS devices.".to_string()
  } else {
    detail.trim().to_string()
  }
}

fn irecovery_probe_connected_device() -> Result<Option<(IRecoveryDeviceProbe, String)>, String> {
  let out = run_command_timeout("irecovery", &["-q"], 5)?;
  let raw_output = normalize_command_output(&out.stdout, &out.stderr);
  if !out.status.success() {
    if raw_output.trim().is_empty() {
      return Ok(None);
    }
    let lower = raw_output.to_lowercase();
    if lower.contains("no device found") || lower.contains("unable to connect") || lower.contains("no apple device") {
      return Ok(None);
    }
    return Err(first_non_empty_line(&raw_output).unwrap_or_else(|| "irecovery query failed".to_string()));
  }

  let probe = parse_irecovery_query(&raw_output);
  Ok(probe.map(|probe| (probe, raw_output)))
}

fn build_irecovery_device(probe: &IRecoveryDeviceProbe, detail: &str) -> Option<IosDevice> {
  let ecid = probe.ecid.clone()?;
  let mode = probe.mode.clone().unwrap_or_else(|| detect_ios_mode_from_detail(detail));
  let selector = build_ecid_selector(&ecid);
  let product_type = probe.product_type.clone();
  let model_identifier = probe.model_identifier.clone();
  let name = Some(match mode.as_str() {
    "dfu" => "Recovery iPhone (DFU)".to_string(),
    "recovery" => "Recovery iPhone".to_string(),
    _ => "iPhone/iPad".to_string(),
  });

  Some(IosDevice {
    udid: selector,
    ecid: Some(ecid),
    name,
    model_identifier,
    product_type,
    ios_version: None,
    mode: mode.clone(),
    state: if mode == "dfu" || mode == "recovery" {
      "ready".to_string()
    } else {
      "unknown_error".to_string()
    },
    readiness: IosDeviceReadiness {
      connected: true,
      unlocked: false,
      trusted: false,
      paired: false,
      passcode_required: false,
      trust_prompt_pending: false,
      pair_record_missing: false,
    },
    detail: Some(detail.to_string()),
  })
}

fn list_ios_udids() -> Vec<String> {
  if let Ok(out) = run_command_timeout("idevice_id", &["-l"], 4) {
    if out.status.success() {
      return String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(|line| line.trim())
        .filter(|line| !line.is_empty())
        .map(|line| line.to_string())
        .collect();
    }
  }
  vec![]
}

fn irecovery_device_visible(ecid: &str) -> bool {
  let out = match run_command_timeout("irecovery", &["-q", "-i", ecid], 4) {
    Ok(out) => out,
    Err(_) => return false,
  };
  if !out.status.success() {
    return false;
  }
  let raw_output = normalize_command_output(&out.stdout, &out.stderr);
  if raw_output.trim().is_empty() {
    return false;
  }
  match parse_irecovery_query(&raw_output) {
    Some(probe) => probe.ecid.as_deref().map(|value| value == normalize_ecid(ecid)).unwrap_or(true),
    None => true,
  }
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
      ios_tool_status("irecovery"),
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
  let mut devices: Vec<IosDevice> = vec![];
  let mut scan_error: Option<String> = None;
  let mut raw_output_parts: Vec<String> = vec![];

  match run_command_timeout("idevice_id", &["-l"], 4) {
    Ok(list) if list.status.success() => {
      let raw = String::from_utf8_lossy(&list.stdout).to_string();
      if !raw.trim().is_empty() {
        raw_output_parts.push(raw.clone());
      }
      let udids: Vec<String> = raw
        .lines()
        .map(|line| line.trim())
        .filter(|line| !line.is_empty())
        .map(|line| line.to_string())
        .collect();

      for udid in udids {
        let name = ios_device_info(&udid, "DeviceName");
        match name {
          Ok(name_ok) => {
            let ios_version = ios_device_info(&udid, "ProductVersion").ok();
            let product_type = ios_device_info(&udid, "ProductType").ok();
            let model_identifier = ios_device_info(&udid, "HardwareModel").ok();
            devices.push(IosDevice {
              udid,
              ecid: None,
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
              ecid: None,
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
    }
    Ok(list) => {
      let raw = normalize_command_output(&list.stdout, &list.stderr);
      if !raw.trim().is_empty() {
        raw_output_parts.push(raw.clone());
      }
      scan_error = Some(ios_scan_error_message(&raw));
    }
    Err(err) => {
      scan_error = Some(format!("iOS detection requires libimobiledevice tools. {err}"));
    }
  }

  match irecovery_probe_connected_device() {
    Ok(Some((probe, raw_output))) => {
      if !raw_output.trim().is_empty() {
        raw_output_parts.push(raw_output.clone());
      }
      if let Some(recovery_device) = build_irecovery_device(&probe, &raw_output) {
        devices.retain(|device| device.mode == "normal");
        if !devices.iter().any(|device| device.udid == recovery_device.udid) {
          devices.push(recovery_device);
        }
      }
    }
    Ok(None) => {}
    Err(err) => {
      if scan_error.is_none() {
        scan_error = Some(err);
      }
    }
  }

  let no_devices = devices.is_empty();
  IosScanResult {
    devices,
    error: if no_devices { scan_error } else { None },
    raw_list_output: if raw_output_parts.is_empty() {
      None
    } else {
      Some(raw_output_parts.join("\n"))
    },
  }
}

fn build_restore_preflight(udid: &str) -> IosFirmwarePrepareResult {
  let mut checks: Vec<IosFirmwarePreflightCheck> = vec![];
  let tools = ios_restore_tool_statuses();
  let missing_tools: Vec<String> = tools.iter().filter(|tool| !tool.present).map(|tool| tool.name.clone()).collect();
  checks.push(IosFirmwarePreflightCheck {
    key: "tooling".to_string(),
    label: "Tooling".to_string(),
    ok: missing_tools.is_empty(),
    severity: "blocking".to_string(),
    detail: if missing_tools.is_empty() {
      "idevicerestore, ideviceinfo, idevice_id, irecovery, and curl are available.".to_string()
    } else {
      format!("Missing required tools: {}", missing_tools.join(", "))
    },
  });

  let scan = ios_scan_impl();
  let scan_ok = scan.error.is_none();
  checks.push(IosFirmwarePreflightCheck {
    key: "scan".to_string(),
    label: "Device Scan".to_string(),
    ok: scan_ok,
    severity: "blocking".to_string(),
    detail: scan
      .error
      .clone()
      .unwrap_or_else(|| "iOS device scan succeeded.".to_string()),
  });

  let maybe_device = scan.devices.iter().find(|device| device.udid == udid).cloned();
  let device = maybe_device.clone();
  checks.push(IosFirmwarePreflightCheck {
    key: "device_present".to_string(),
    label: "Selected Device".to_string(),
    ok: device.is_some(),
    severity: "blocking".to_string(),
    detail: match &device {
      Some(found) => format!(
        "Detected {} ({}) in {} mode.",
        found.name.clone().unwrap_or_else(|| "iPhone/iPad".to_string()),
        found.product_type.clone().or(found.model_identifier.clone()).unwrap_or_else(|| found.udid.clone()),
        found.mode
      ),
      None => "Selected device is not currently visible to the iOS backend.".to_string(),
    },
  });

  let mode_ok = match &device {
    Some(found) => found.mode == "normal" || found.mode == "recovery" || found.mode == "dfu",
    None => false,
  };
  checks.push(IosFirmwarePreflightCheck {
    key: "mode".to_string(),
    label: "Supported Mode".to_string(),
    ok: mode_ok,
    severity: "blocking".to_string(),
    detail: match &device {
      Some(found) if found.mode == "normal" => "Device is in normal mode.".to_string(),
      Some(found) if found.mode == "recovery" => "Device is already in recovery mode.".to_string(),
      Some(found) if found.mode == "dfu" => "Device is already in DFU mode.".to_string(),
      Some(found) => format!("Mode {} is not supported for the technician-beta wipe restore flow.", found.mode),
      None => "Device mode could not be determined because the device is not visible.".to_string(),
    },
  });

  let readiness_ok = match &device {
    Some(found) if found.mode == "recovery" || found.mode == "dfu" => true,
    Some(found) => found.readiness.connected && found.readiness.unlocked && found.readiness.trusted && found.readiness.paired,
    None => false,
  };
  checks.push(IosFirmwarePreflightCheck {
    key: "readiness".to_string(),
    label: "Readiness".to_string(),
    ok: readiness_ok,
    severity: "blocking".to_string(),
    detail: match &device {
      Some(found) if found.mode == "recovery" || found.mode == "dfu" => {
        format!("{} mode bypasses trust/pairing requirements for restore.", found.mode.to_uppercase())
      }
      Some(found) if readiness_ok => "Device is connected, unlocked, trusted, and paired.".to_string(),
      Some(found) => found
        .detail
        .clone()
        .unwrap_or_else(|| "Unlock the device, accept Trust, and pair it before retrying.".to_string()),
      None => "Readiness could not be evaluated because the device is not visible.".to_string(),
    },
  });

  checks.push(IosFirmwarePreflightCheck {
    key: "operator_power".to_string(),
    label: "Operator Power Check".to_string(),
    ok: true,
    severity: "warning".to_string(),
    detail: "Technician must keep the Linux host on reliable power and use a direct, stable USB connection during restore.".to_string(),
  });

  let blocking_reason = checks
    .iter()
    .find(|check| check.severity == "blocking" && !check.ok)
    .map(|check| check.detail.clone());
  let preflight = IosFirmwarePreflight {
    ok: blocking_reason.is_none(),
    blocking_reason: blocking_reason.clone(),
    checks,
    operator_notes: vec![
      "Technician beta: use only on supported recent iPhones with a direct USB connection.".to_string(),
      "This workflow erases the target device. Confirm identity before proceeding.".to_string(),
      "If the restore fails mid-flight, keep the device connected and retry from recovery mode or DFU mode.".to_string(),
    ],
  };

  IosFirmwarePrepareResult {
    ok: preflight.ok,
    detail: if preflight.ok {
      Some("Restore preflight passed.".to_string())
    } else {
      blocking_reason
    },
    preflight,
    artifact: None,
  }
}

fn build_restore_artifact_prepare(udid: &str) -> IosFirmwareArtifactPrepareResult {
  let preflight = build_restore_preflight(udid);
  if !preflight.ok {
    return IosFirmwareArtifactPrepareResult {
      ok: false,
      state: "preflight_failed".to_string(),
      detail: preflight
        .detail
        .or(preflight.preflight.blocking_reason.clone())
        .or(Some("Restore preflight failed.".to_string())),
      artifact: None,
      stages: vec![IosFirmwareStage {
        stage: "preflight_passed".to_string(),
        message: "Quick preflight failed.".to_string(),
      }],
    };
  }

  let scan = ios_scan_impl();
  let maybe_device = scan.devices.iter().find(|device| device.udid == udid).cloned();
  let device = match maybe_device {
    Some(found) => found,
    None => {
      return IosFirmwareArtifactPrepareResult {
        ok: false,
        state: "firmware_prepare_failed".to_string(),
        detail: Some("Selected device is no longer visible to the iOS backend.".to_string()),
        artifact: None,
        stages: vec![IosFirmwareStage {
          stage: "preparing_firmware".to_string(),
          message: "Selected device is no longer visible.".to_string(),
        }],
      }
    }
  };

  let identifier = device
    .product_type
    .clone()
    .or(device.model_identifier.clone())
    .unwrap_or_default();
  if identifier.is_empty() {
    return IosFirmwareArtifactPrepareResult {
      ok: false,
      state: "firmware_prepare_failed".to_string(),
      detail: Some("Device identifier could not be read, so IPSW selection cannot continue.".to_string()),
      artifact: None,
      stages: vec![IosFirmwareStage {
        stage: "resolving_ipsw".to_string(),
        message: "Device identifier could not be read.".to_string(),
      }],
    };
  }

  let resolved = match resolve_restore_artifact(&identifier) {
    Ok(artifact) => artifact,
    Err(err) => {
      return IosFirmwareArtifactPrepareResult {
        ok: false,
        state: "firmware_prepare_failed".to_string(),
        detail: Some(err),
        artifact: None,
        stages: vec![IosFirmwareStage {
          stage: "resolving_ipsw".to_string(),
          message: "Failed to resolve signed IPSW.".to_string(),
        }],
      }
    }
  };

  let initial_message = if resolved.cached {
    "Using cached signed IPSW."
  } else {
    "Resolved signed IPSW metadata."
  };

  let prepared = match ensure_restore_artifact_downloaded(&resolved) {
    Ok(artifact) => artifact,
    Err(err) => {
      return IosFirmwareArtifactPrepareResult {
        ok: false,
        state: "firmware_prepare_failed".to_string(),
        detail: Some(err),
        artifact: None,
        stages: vec![
          IosFirmwareStage {
            stage: "resolving_ipsw".to_string(),
            message: initial_message.to_string(),
          },
          IosFirmwareStage {
            stage: "preparing_firmware".to_string(),
            message: "Firmware preparation failed.".to_string(),
          },
        ],
      }
    }
  };

  let preparation_message = if prepared.cached {
    "Firmware cache hit verified."
  } else {
    "Firmware downloaded and verified."
  };

  IosFirmwareArtifactPrepareResult {
    ok: true,
    state: "firmware_ready".to_string(),
    detail: Some(if prepared.cached {
      format!(
        "Firmware ready. Using cached IPSW {} ({}).",
        prepared.version, prepared.buildid
      )
    } else {
      format!(
        "Firmware ready. Downloaded IPSW {} ({}).",
        prepared.version, prepared.buildid
      )
    }),
    artifact: Some(prepared),
    stages: vec![
      IosFirmwareStage {
        stage: "resolving_ipsw".to_string(),
        message: initial_message.to_string(),
      },
      IosFirmwareStage {
        stage: "preparing_firmware".to_string(),
        message: preparation_message.to_string(),
      },
      IosFirmwareStage {
        stage: "firmware_ready".to_string(),
        message: "Signed firmware is ready for restore.".to_string(),
      },
    ],
  }
}

#[tauri::command]
pub async fn ios_firmware_restore_preflight(udid: String) -> IosFirmwarePrepareResult {
  match tauri::async_runtime::spawn_blocking(move || build_restore_preflight(&udid)).await {
    Ok(v) => v,
    Err(e) => IosFirmwarePrepareResult {
      ok: false,
      detail: Some(format!("ios_firmware_restore_preflight task failed: {e}")),
      preflight: IosFirmwarePreflight {
        ok: false,
        blocking_reason: Some("Restore preflight task failed.".to_string()),
        checks: vec![IosFirmwarePreflightCheck {
          key: "preflight_task".to_string(),
          label: "Preflight Task".to_string(),
          ok: false,
          severity: "blocking".to_string(),
          detail: format!("Restore preflight task failed: {e}"),
        }],
        operator_notes: vec![],
      },
      artifact: None,
    },
  }
}

#[tauri::command]
pub async fn ios_firmware_prepare_artifact(udid: String) -> IosFirmwareArtifactPrepareResult {
  match tauri::async_runtime::spawn_blocking(move || build_restore_artifact_prepare(&udid)).await {
    Ok(v) => v,
    Err(e) => IosFirmwareArtifactPrepareResult {
      ok: false,
      state: "firmware_prepare_failed".to_string(),
      detail: Some(format!("ios_firmware_prepare_artifact task failed: {e}")),
      artifact: None,
      stages: vec![IosFirmwareStage {
        stage: "preparing_firmware".to_string(),
        message: format!("Firmware preparation task failed: {e}"),
      }],
    },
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum IosReconnectObservation {
  NormalVisible,
  RecoveryExited,
  Timeout,
}

fn run_idevicerestore(operation: &str, udid: String) -> IosFirmwareResult {
  let target = parse_ios_restore_selector(&udid);
  let mut owned_args: Vec<String> = vec![];
  match target.selector_kind {
    IosRestoreSelectorKind::Udid => {
      if let Some(value) = target.udid.as_ref() {
        owned_args.push("--udid".to_string());
        owned_args.push(value.clone());
      }
    }
    IosRestoreSelectorKind::Ecid => {
      if let Some(value) = target.ecid.as_ref() {
        owned_args.push("--ecid".to_string());
        owned_args.push(value.clone());
      }
    }
  }
  owned_args.push("--latest".to_string());
  if operation == "update" {
    owned_args.push("--update".to_string());
  } else {
    owned_args.push("--erase".to_string());
  }
  let args: Vec<&str> = owned_args.iter().map(String::as_str).collect();

  let out = match run_command_timeout("idevicerestore", &args, 60 * 60) {
    Ok(v) => v,
    Err(e) => {
      return IosFirmwareResult {
        ok: false,
        operation: operation.to_string(),
        state: "error".to_string(),
        outcome_code: "error".to_string(),
        detail: Some(e),
        recovery_guidance: Some(build_ios_restore_guidance("error")),
        last_stage: None,
        preflight: None,
        artifact: None,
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
    let reconnect_observation = wait_for_ios_reconnect(&udid, 120);
    let state = match reconnect_observation {
      IosReconnectObservation::NormalVisible => "completed",
      IosReconnectObservation::RecoveryExited => "completed_recovery_transition",
      IosReconnectObservation::Timeout => "completed_reconnect_pending",
    };
    let outcome_code = match reconnect_observation {
      IosReconnectObservation::NormalVisible => "success",
      IosReconnectObservation::RecoveryExited => "recovery_transition_observed",
      IosReconnectObservation::Timeout => "reconnect_pending",
    };
    return IosFirmwareResult {
      ok: true,
      operation: operation.to_string(),
      state: state.to_string(),
      outcome_code: outcome_code.to_string(),
      detail: Some(match first_non_empty_line(&raw_output) {
        Some(v) if reconnect_observation == IosReconnectObservation::NormalVisible => v,
        Some(v) if reconnect_observation == IosReconnectObservation::RecoveryExited => {
          format!("{v} (device exited recovery/DFU, but normal-mode reconnect is still settling)")
        }
        Some(v) => format!("{v} (device reconnect not yet observed)"),
        None if reconnect_observation == IosReconnectObservation::NormalVisible => "Firmware operation completed.".to_string(),
        None if reconnect_observation == IosReconnectObservation::RecoveryExited => {
          "Firmware operation completed and the device exited recovery/DFU.".to_string()
        }
        None => "Firmware operation completed, but reconnect was not observed yet.".to_string(),
      }),
      recovery_guidance: Some(build_ios_restore_guidance(if reconnect_observation == IosReconnectObservation::Timeout {
        "reconnect_timeout"
      } else {
        "completed"
      })),
      last_stage: stages.last().map(|stage| stage.stage.clone()),
      preflight: None,
      artifact: None,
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
    outcome_code: "restore_failed".to_string(),
    detail: first_non_empty_line(&raw_output),
    recovery_guidance: Some(build_ios_restore_guidance(&state)),
    last_stage: stages.last().map(|stage| stage.stage.clone()),
    preflight: None,
    artifact: None,
    stages,
    raw_output: Some(raw_output),
  }
}

fn run_idevicerestore_restore(udid: String) -> IosFirmwareResult {
  let prepare = build_restore_preflight(&udid);
  let preflight = prepare.preflight.clone();
  let artifact = prepare.artifact.clone();
  if !prepare.ok {
    return IosFirmwareResult {
      ok: false,
      operation: "restore".to_string(),
      state: "preflight_failed".to_string(),
      outcome_code: "preflight_failed".to_string(),
      detail: prepare.detail.clone(),
      recovery_guidance: Some(build_ios_restore_guidance("preflight_failed")),
      last_stage: Some("preflight".to_string()),
      preflight: Some(preflight),
      artifact,
      stages: vec![IosFirmwareStage {
        stage: "preflight".to_string(),
        message: "Restore preflight failed.".to_string(),
      }],
      raw_output: None,
    };
  }

  let artifact = match artifact {
    Some(v) => v,
    None => {
      return IosFirmwareResult {
        ok: false,
        operation: "restore".to_string(),
        state: "ipsw_resolution_failed".to_string(),
        outcome_code: "ipsw_resolution_failed".to_string(),
        detail: Some("Restore preflight passed, but no IPSW artifact was attached.".to_string()),
        recovery_guidance: Some(build_ios_restore_guidance("ipsw_resolution_failed")),
        last_stage: Some("preflight".to_string()),
        preflight: Some(preflight),
        artifact: None,
        stages: vec![IosFirmwareStage {
          stage: "preflight".to_string(),
          message: "Restore preflight did not yield a firmware artifact.".to_string(),
        }],
        raw_output: None,
      }
    }
  };

  let local_path = match artifact.local_path.clone() {
    Some(v) => v,
    None => {
      return IosFirmwareResult {
        ok: false,
        operation: "restore".to_string(),
        state: "ipsw_resolution_failed".to_string(),
        outcome_code: "ipsw_resolution_failed".to_string(),
        detail: Some("Prepared IPSW artifact is missing a local path.".to_string()),
        recovery_guidance: Some(build_ios_restore_guidance("ipsw_resolution_failed")),
        last_stage: Some("preflight".to_string()),
        preflight: Some(preflight),
        artifact: Some(artifact),
        stages: vec![IosFirmwareStage {
          stage: "preflight".to_string(),
          message: "Restore artifact was missing a local path.".to_string(),
        }],
        raw_output: None,
      }
    }
  };

  let target = parse_ios_restore_selector(&udid);
  let mut owned_args: Vec<String> = vec![];
  match target.selector_kind {
    IosRestoreSelectorKind::Udid => {
      if let Some(value) = target.udid.as_ref() {
        owned_args.push("--udid".to_string());
        owned_args.push(value.clone());
      }
    }
    IosRestoreSelectorKind::Ecid => {
      if let Some(value) = target.ecid.as_ref() {
        owned_args.push("--ecid".to_string());
        owned_args.push(value.clone());
      }
    }
  }
  owned_args.push("--erase".to_string());
  owned_args.push(local_path.clone());
  let args: Vec<&str> = owned_args.iter().map(String::as_str).collect();
  let out = match run_command_timeout("idevicerestore", &args, 2 * 60 * 60) {
    Ok(v) => v,
    Err(e) => {
      return IosFirmwareResult {
        ok: false,
        operation: "restore".to_string(),
        state: if e.contains("timed out") { "restore_timeout".to_string() } else { "error".to_string() },
        outcome_code: if e.contains("timed out") { "restore_timeout".to_string() } else { "error".to_string() },
        detail: Some(e.clone()),
        recovery_guidance: Some(build_ios_restore_guidance(if e.contains("timed out") { "restore_failed" } else { "error" })),
        last_stage: Some("flashing".to_string()),
        preflight: Some(preflight),
        artifact: Some(artifact),
        stages: vec![IosFirmwareStage {
          stage: "flashing".to_string(),
          message: "idevicerestore did not complete.".to_string(),
        }],
        raw_output: None,
      }
    }
  };

  let raw_output = normalize_command_output(&out.stdout, &out.stderr);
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
    let reconnect_observation = wait_for_ios_reconnect(&udid, 180);
    let state = match reconnect_observation {
      IosReconnectObservation::NormalVisible => "completed",
      IosReconnectObservation::RecoveryExited => "completed_recovery_transition",
      IosReconnectObservation::Timeout => "completed_reconnect_pending",
    };
    let outcome_code = match reconnect_observation {
      IosReconnectObservation::NormalVisible => "success",
      IosReconnectObservation::RecoveryExited => "recovery_transition_observed",
      IosReconnectObservation::Timeout => "reconnect_pending",
    };
    return IosFirmwareResult {
      ok: true,
      operation: "restore".to_string(),
      state: state.to_string(),
      outcome_code: outcome_code.to_string(),
      detail: Some(match first_non_empty_line(&raw_output) {
        Some(v) if reconnect_observation == IosReconnectObservation::NormalVisible => v,
        Some(v) if reconnect_observation == IosReconnectObservation::RecoveryExited => {
          format!("{v} (device exited recovery/DFU, but normal-mode reconnect is still settling)")
        }
        Some(v) => format!("{v} (device reconnect not yet observed)"),
        None if reconnect_observation == IosReconnectObservation::NormalVisible => "Wipe restore completed.".to_string(),
        None if reconnect_observation == IosReconnectObservation::RecoveryExited => {
          "Wipe restore completed and the device exited recovery/DFU.".to_string()
        }
        None => "Restore completed, but reconnect was not observed yet.".to_string(),
      }),
      recovery_guidance: Some(build_ios_restore_guidance(if reconnect_observation == IosReconnectObservation::Timeout {
        "reconnect_timeout"
      } else {
        "completed"
      })),
      last_stage: stages.last().map(|stage| stage.stage.clone()).or(Some("completed".to_string())),
      preflight: Some(preflight),
      artifact: Some(artifact),
      stages,
      raw_output: Some(raw_output),
    };
  }

  let lower = raw_output.to_lowercase();
  let state = if lower.contains("not trusted") || lower.contains("trust") {
    "not_trusted"
  } else if lower.contains("passcode") || lower.contains("locked") {
    "locked"
  } else if lower.contains("usbmuxd") || lower.contains("lockdown") || lower.contains("connection") || lower.contains("broken pipe") {
    "connection_error"
  } else {
    "restore_failed"
  };

  IosFirmwareResult {
    ok: false,
    operation: "restore".to_string(),
    state: state.to_string(),
    outcome_code: state.to_string(),
    detail: first_non_empty_line(&raw_output),
    recovery_guidance: Some(build_ios_restore_guidance(state)),
    last_stage: stages.last().map(|stage| stage.stage.clone()),
    preflight: Some(preflight),
    artifact: Some(artifact),
    stages,
    raw_output: Some(raw_output),
  }
}

fn wait_for_ios_reconnect(selector: &str, timeout_secs: u64) -> IosReconnectObservation {
  let target = parse_ios_restore_selector(selector);
  let mut elapsed = 0u64;
  let sleep_step = 3u64;
  while elapsed < timeout_secs {
    let connected_udids = list_ios_udids();
    match target.selector_kind {
      IosRestoreSelectorKind::Udid => {
        if let Some(udid) = target.udid.as_ref() {
          if connected_udids.iter().any(|line| line == udid) {
            return IosReconnectObservation::NormalVisible;
          }
        }
      }
      IosRestoreSelectorKind::Ecid => {
        if let Some(ecid) = target.ecid.as_ref() {
          if connected_udids.iter().any(|line| !line.trim().is_empty()) {
            return IosReconnectObservation::NormalVisible;
          }
          if !irecovery_device_visible(ecid) {
            return IosReconnectObservation::RecoveryExited;
          }
        }
      }
    }
    std::thread::sleep(std::time::Duration::from_secs(sleep_step));
    elapsed += sleep_step;
  }
  IosReconnectObservation::Timeout
}

#[tauri::command]
pub async fn ios_firmware_update(udid: String) -> IosFirmwareResult {
  match tauri::async_runtime::spawn_blocking(move || run_idevicerestore("update", udid)).await {
    Ok(v) => v,
    Err(e) => IosFirmwareResult {
      ok: false,
      operation: "update".to_string(),
      state: "error".to_string(),
      outcome_code: "error".to_string(),
      detail: Some(format!("ios_firmware_update task failed: {e}")),
      recovery_guidance: Some(build_ios_restore_guidance("error")),
      last_stage: None,
      preflight: None,
      artifact: None,
      stages: vec![],
      raw_output: None,
    },
  }
}

#[tauri::command]
pub async fn ios_firmware_restore(udid: String) -> IosFirmwareResult {
  match tauri::async_runtime::spawn_blocking(move || run_idevicerestore_restore(udid)).await {
    Ok(v) => v,
    Err(e) => IosFirmwareResult {
      ok: false,
      operation: "restore".to_string(),
      state: "error".to_string(),
      outcome_code: "error".to_string(),
      detail: Some(format!("ios_firmware_restore task failed: {e}")),
      recovery_guidance: Some(build_ios_restore_guidance("error")),
      last_stage: None,
      preflight: None,
      artifact: None,
      stages: vec![],
      raw_output: None,
    },
  }
}
