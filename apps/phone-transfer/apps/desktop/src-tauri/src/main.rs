#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod adb;
mod ios;
mod process_utils;

use crate::adb::{
  adb_exec_out_run_as_cat, adb_forward, adb_forward_list, adb_install_apk, adb_install_apk_impl, adb_logcat, adb_pm_grant_permissions, adb_pull, adb_push,
  adb_scan, adb_shell, adb_start_activity, adb_start_foreground_service,
};
use crate::ios::{
  ios_backend_status, ios_backup_to_disk, ios_firmware_prepare_artifact, ios_firmware_restore, ios_firmware_restore_preflight, ios_firmware_update, ios_pair,
  ios_restore_from_backup, ios_scan,
};
use base64::Engine as _;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use tauri::Manager;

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
  use super::{collect_files_recursive, sha256_hex};
  use crate::ios::{
    classify_ios_readiness, detect_ios_mode_from_detail, ios_product_family, ios_version_is_newer, normalize_ecid, parse_idevicebackup2_stage,
    parse_idevicerestore_stage, parse_irecovery_query, parse_ios_restore_selector,
  };
  use crate::process_utils::redact_secret;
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
  fn normalize_ecid_strips_prefix_and_lowercases() {
    assert_eq!(normalize_ecid("0x0012ABcd"), "0012abcd");
    assert_eq!(normalize_ecid("0012ABCD"), "0012abcd");
  }

  #[test]
  fn parse_ios_restore_selector_supports_ecid_prefix() {
    let ecid_selector = parse_ios_restore_selector("ecid:0x0012ABcd");
    assert_eq!(ecid_selector.ecid.as_deref(), Some("0012abcd"));
    assert!(ecid_selector.udid.is_none());

    let udid_selector = parse_ios_restore_selector("00008020-REALUDID");
    assert_eq!(udid_selector.udid.as_deref(), Some("00008020-REALUDID"));
    assert!(udid_selector.ecid.is_none());
  }

  #[test]
  fn parse_irecovery_query_extracts_mode_and_identifiers() {
    let raw = "ECID: 0x00000123456789ab\nMODE: DFU\nPRODUCT: iPhone15,4\nMODEL: d37ap\n";
    let probe = parse_irecovery_query(raw).expect("probe");
    assert_eq!(probe.ecid.as_deref(), Some("00000123456789ab"));
    assert_eq!(probe.mode.as_deref(), Some("dfu"));
    assert_eq!(probe.product_type.as_deref(), Some("iPhone15,4"));
    assert_eq!(probe.model_identifier.as_deref(), Some("d37ap"));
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
      ios_firmware_restore_preflight,
      ios_firmware_prepare_artifact,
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
