//! Vardir Bench: the technician's toolkit that runs from a USB stick.
//!
//! Bench writes nothing outside the stick. Its job log lives next to the
//! executable in `bench-data/jobs.jsonl`.

// No console window on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cleanroom;
mod jobs;
mod phone_transfer;
mod profile_port;

use std::path::{Path, PathBuf};

slint::include_modules!();

fn main() -> Result<(), slint::PlatformError> {
    let ui = AppWindow::new()?;
    let stick = stick_dir();

    ui.global::<Theme>().set_dark(theme_is_dark());
    ui.set_host_linux(cfg!(target_os = "linux"));
    ui.set_stick_detail(stick_detail(&stick).into());
    ui.set_jobs(jobs::recent(&stick));
    // Lives as long as the window: it watches for drives being plugged in.
    let _drive_watch = profile_port::install(&ui, &stick);
    // adb, for every tool that talks to phones: from the stick, with its key
    // kept on the stick.
    bench_adb::set_platform_tools(stick.join("platform-tools"));
    phonetransfer_core::helper::set_apk(stick.join("helpers").join("phone-helper.apk"));
    bench_adb::set_home(stick.join("bench-data").join("adb"));
    let _phone_watch = cleanroom::install(&ui, &stick);
    let _transfer_watch = phone_transfer::install(&ui, &stick);

    let result = ui.run();
    bench_adb::stop_server_if_started();
    result
}

/// The folder Bench runs from: the stick, in normal use.
fn stick_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Dark unless asked otherwise with `--theme light` or `BENCH_THEME=light`.
fn theme_is_dark() -> bool {
    let arg = std::env::args().skip_while(|a| a != "--theme").nth(1);
    let choice = arg.or_else(|| std::env::var("BENCH_THEME").ok());
    choice.as_deref() != Some("light")
}

/// `E:\ · 14.2 GB free · v0.1.0`
fn stick_detail(stick: &Path) -> String {
    let root = stick
        .ancestors()
        .last()
        .map(|r| r.display().to_string())
        .unwrap_or_default();
    let version = concat!("v", env!("CARGO_PKG_VERSION"));
    match fs4::available_space(stick) {
        Ok(bytes) => format!("{root} · {} free · {version}", human_size(bytes)),
        Err(_) => format!("{root} · {version}"),
    }
}

fn human_size(bytes: u64) -> String {
    const GB: f64 = 1_000_000_000.0;
    const MB: f64 = 1_000_000.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.1} GB", b / GB)
    } else {
        format!("{:.0} MB", b / MB)
    }
}
