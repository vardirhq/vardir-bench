//! Vardir Bench: the technician's toolkit that runs from a USB stick.
//!
//! Bench writes nothing outside the stick. Its job log lives next to the
//! executable in `bench-data/jobs.jsonl`.

// No console window on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs,
    path::{Path, PathBuf},
    rc::Rc,
};

use serde::Deserialize;
use slint::{ModelRc, SharedString, VecModel};

slint::include_modules!();

/// How many finished jobs the home screen lists.
const RECENT_JOBS: usize = 3;

fn main() -> Result<(), slint::PlatformError> {
    let ui = AppWindow::new()?;
    let stick = stick_dir();

    ui.global::<Theme>().set_dark(theme_is_dark());
    ui.set_host_linux(cfg!(target_os = "linux"));
    ui.set_stick_detail(stick_detail(&stick).into());
    ui.set_jobs(ModelRc::from(Rc::new(VecModel::from(recent_jobs(&stick)))));

    ui.run()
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

/// One line of `bench-data/jobs.jsonl`, written by a tool when a job finishes.
#[derive(Deserialize)]
struct JobRecord {
    title: String,
    detail: String,
    outcome: Outcome,
    outcome_text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Outcome {
    Ok,
    Warn,
    Failed,
}

/// The newest finished jobs first. A missing or unreadable log means no jobs;
/// a line that doesn't parse is skipped rather than hiding the rest.
fn recent_jobs(stick: &Path) -> Vec<Job> {
    let Ok(log) = fs::read_to_string(stick.join("bench-data").join("jobs.jsonl")) else {
        return Vec::new();
    };
    log.lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<JobRecord>(line).ok())
        .take(RECENT_JOBS)
        .map(|r| Job {
            title: SharedString::from(r.title),
            detail: SharedString::from(r.detail),
            outcome: match r.outcome {
                Outcome::Ok => Status::Ok,
                Outcome::Warn => Status::Warn,
                Outcome::Failed => Status::Danger,
            },
            outcome_text: SharedString::from(r.outcome_text),
        })
        .collect()
}
