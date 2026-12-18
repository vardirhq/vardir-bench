//! Profile-port inside Bench. The logic is the profileport-flow crate, shared
//! with profile-port's own desktop app; this module only moves values between
//! it and the `Port` global in `ui/profile_port.slint`, runs long jobs off the
//! UI thread, and records finished jobs in the stick's job log.

use std::{
    cell::RefCell,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use profileport_engine::{
    self as engine, package::TransferCode, ExportOptions, PreparedExport, Progress,
};
use profileport_flow::{self as flow, BackupItem, Badge, Choice, DriveChoice};
use slint::{ComponentHandle, ModelRc, Timer, TimerMode, VecModel};

use crate::{
    jobs::{self, JobRecord, Outcome as LogOutcome},
    AppWindow, BackupRow, DriveItem, Port, ProfileItem, Status,
};

/// The page name Bench's window uses for this tool.
const PAGE: &str = "profile-port";

fn port(app: &AppWindow) -> Port<'_> {
    app.global::<Port>()
}

/// The package prepared for backup, waiting for the code to be confirmed.
/// Shared with the worker thread that prepares it, hence `Arc<Mutex>`.
type Prepared = Arc<Mutex<Option<(PreparedExport, TransferCode)>>>;

fn take_prepared(prepared: &Prepared) -> Option<(PreparedExport, TransferCode)> {
    prepared.lock().unwrap_or_else(|e| e.into_inner()).take()
}

/// What the rows on screen stand for. UI thread only.
#[derive(Default)]
struct State {
    profiles: Vec<Choice>,
    drives: Vec<DriveChoice>,
    backups: Vec<BackupItem>,
    /// The backup made last, for "Check backup now".
    last_backup: Option<PathBuf>,
}

type Shared = Rc<RefCell<State>>;

/// The result of a background job, shown when it finishes.
struct Outcome {
    status: String,
    details: String,
    ok: bool,
    offer_wipe: bool,
    offer_check: bool,
    /// Select the backup in this folder afterwards.
    select: Option<PathBuf>,
    /// The line for the stick's job log.
    log: Option<JobRecord>,
}

impl Outcome {
    fn new((status, details): (String, String), ok: bool) -> Self {
        Self {
            status,
            details,
            ok,
            offer_wipe: false,
            offer_check: false,
            select: None,
            log: None,
        }
    }

    fn logged(
        mut self,
        title: String,
        detail: String,
        outcome: LogOutcome,
        outcome_text: &str,
    ) -> Self {
        self.log = Some(JobRecord {
            title,
            detail,
            outcome,
            outcome_text: outcome_text.into(),
        });
        self
    }
}

/// "16 Dec 2026 15:40 UTC", now.
fn log_when() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    flow::utc_date_time(now)
}

/// "48.2 GB · 16 Dec 2026 15:40 UTC" for the job log.
fn log_detail(bytes: u64) -> String {
    format!("{} · {}", flow::human_bytes(bytes), log_when())
}

/// Split report text into its summary (the first line) and the items it
/// lists (the rest, one per line).
fn split_details(details: &str) -> (&str, &str) {
    details.split_once('\n').unwrap_or((details, ""))
}

/// The counters and the file being worked on, for the progress view.
fn progress_lines(p: &Progress) -> (String, String) {
    if p.files == 0 && p.bytes > 0 && p.current.starts_with("Overwriting") {
        return (p.current.clone(), String::new());
    }
    (
        format!("{} files · {}", p.files, flow::human_bytes(p.bytes)),
        p.current.clone(),
    )
}

fn progress_callback(weak: slint::Weak<AppWindow>) -> impl FnMut(&Progress) {
    let mut last = Instant::now() - Duration::from_secs(1);
    move |p| {
        if last.elapsed() < Duration::from_millis(150) {
            return;
        }
        last = Instant::now();
        let (stats, current) = progress_lines(p);
        let weak = weak.clone();
        let _ = slint::invoke_from_event_loop(move || {
            if let Some(app) = weak.upgrade() {
                port(&app).set_progress_stats(stats.into());
                port(&app).set_progress_current(current.into());
            }
        });
    }
}

fn set_details(app: &AppWindow, details: &str) {
    let (summary, items) = split_details(details);
    port(app).set_details(summary.into());
    port(app).set_detail_items(items.into());
}

/// Run `task` off the UI thread. Its progress and outcome are shown on the
/// page it was started from; afterwards the drive and backup lists refresh
/// and the job goes into the stick's log.
fn run_job<F>(app: &AppWindow, stick: &Path, title: &str, task: F)
where
    F: FnOnce(slint::Weak<AppWindow>) -> Result<Outcome, String> + Send + 'static,
{
    let p = port(app);
    p.set_confirming_wipe(0);
    p.set_busy(true);
    p.set_offer_wipe(false);
    p.set_offer_check(false);
    p.set_status_ok(true);
    p.set_status(title.into());
    set_details(app, "");
    p.set_progress_stats("".into());
    p.set_progress_current("".into());
    p.set_result_page(p.get_page());
    let weak = app.as_weak();
    let stick = stick.to_path_buf();
    std::thread::spawn(move || {
        let result = task(weak.clone());
        let _ = slint::invoke_from_event_loop(move || {
            let Some(app) = weak.upgrade() else { return };
            let p = port(&app);
            p.set_busy(false);
            let o = result.unwrap_or_else(|e| Outcome::new(("That didn't work".into(), e), false));
            p.set_status(o.status.into());
            set_details(&app, &o.details);
            p.set_status_ok(o.ok);
            p.set_offer_wipe(o.offer_wipe);
            p.set_offer_check(o.offer_check);
            if let Some(record) = o.log {
                // A stick that can't be written to loses the history line,
                // not the job: the result is on screen either way.
                if jobs::append(&stick, &record).is_ok() {
                    app.set_jobs(jobs::recent(&stick));
                }
            }
            let select = o
                .select
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default();
            p.invoke_refresh(select.into());
        });
    });
}

/// Show a message in the result panel without running a job.
fn show_message(app: &AppWindow, status: &str, details: String, ok: bool) {
    let p = port(app);
    p.set_status(status.into());
    set_details(app, &details);
    p.set_status_ok(ok);
    p.set_offer_wipe(false);
    p.set_offer_check(false);
    p.set_result_page(p.get_page());
}

// ---------------------------------------------------------------- models

fn set_profiles(app: &AppWindow, state: &State) {
    let items: Vec<ProfileItem> = state
        .profiles
        .iter()
        .map(|c| ProfileItem {
            title: c.title.clone().into(),
            subtitle: c.subtitle.clone().into(),
            current: c.current,
        })
        .collect();
    port(app).set_profiles(ModelRc::new(VecModel::from(items)));
}

fn drive_item(d: &DriveChoice) -> DriveItem {
    DriveItem {
        title: d.title.clone().into(),
        subtitle: d.subtitle.clone().into(),
        removable: d.removable,
        free_text: d.free_text.clone().into(),
        backups: d.backups as i32,
    }
}

fn backup_row(b: &BackupItem) -> BackupRow {
    BackupRow {
        title: b.title.clone().into(),
        subtitle: b.subtitle.clone().into(),
        badge_text: b.badge_text.clone().into(),
        badge: match b.badge {
            Badge::Good => Status::Ok,
            Badge::Attention => Status::Warn,
            Badge::Neutral => Status::Idle,
        },
        old: b.old,
        interrupted: b.interrupted,
        partly_wiped: b.partly_wiped,
    }
}

fn chosen_profile(state: &State, index: i32) -> Option<PathBuf> {
    state
        .profiles
        .get(usize::try_from(index).ok()?)
        .map(|c| c.path.clone())
}

fn selected_drive(app: &AppWindow, state: &State) -> Option<PathBuf> {
    state
        .drives
        .get(usize::try_from(port(app).get_drive_index()).ok()?)
        .map(|d| d.path.clone())
}

fn selected_backup(app: &AppWindow, state: &State) -> Option<BackupItem> {
    state
        .backups
        .get(usize::try_from(port(app).get_backup_index()).ok()?)
        .cloned()
}

/// Ask for a folder and add it to the profile rows. Returns its index.
fn pick_folder(app: &AppWindow, state: &mut State, title: &str) -> Option<i32> {
    let path = rfd::FileDialog::new().set_title(title).pick_folder()?;
    let index = match state.profiles.iter().position(|c| c.path == path) {
        Some(i) => i,
        None => {
            state.profiles.push(flow::folder_choice(&path));
            state.profiles.len() - 1
        }
    };
    set_profiles(app, state);
    Some(index as i32)
}

/// Re-read the connected drives, keeping the selected one if it's still
/// there, else preferring a drive that holds backups.
fn refresh_drives(app: &AppWindow, state: &mut State, select: Option<PathBuf>) {
    let fresh = flow::drive_choices(&engine::system::list_drives());
    if fresh != state.drives {
        let previous = selected_drive(app, state);
        let index = previous
            .and_then(|p| fresh.iter().position(|d| d.path == p))
            .or_else(|| fresh.iter().position(|d| d.backups > 0))
            .unwrap_or(0);
        let p = port(app);
        p.set_drives(ModelRc::new(VecModel::from(
            fresh.iter().map(drive_item).collect::<Vec<_>>(),
        )));
        p.set_drive_index(index as i32);
        state.drives = fresh;
    }
    refresh_backups(app, state, select);
}

/// Re-read the backups on the selected drive. Selects `select` if given,
/// else keeps the selection, else selects the newest backup.
fn refresh_backups(app: &AppWindow, state: &mut State, select: Option<PathBuf>) {
    let (items, summary) = match selected_drive(app, state) {
        Some(drive) => flow::list_backups(&drive),
        None => (Vec::new(), String::new()),
    };
    let previous = selected_backup(app, state).map(|b| b.path);
    let same = |a: &PathBuf, b: &PathBuf| a == b || a.canonicalize().ok() == b.canonicalize().ok();
    let wanted = select.or(previous.clone());
    let index = wanted
        .and_then(|p| items.iter().position(|b| same(&b.path, &p)))
        .unwrap_or(0);
    let p = port(app);
    p.set_backups_summary(summary.into());
    p.set_old_backups(items.iter().filter(|b| b.old).count() as i32);
    if items != state.backups || p.get_backup_index() != index as i32 {
        p.set_backups(ModelRc::new(VecModel::from(
            items.iter().map(backup_row).collect::<Vec<_>>(),
        )));
        p.set_backup_index(if items.is_empty() { -1 } else { index as i32 });
        if items.get(index).map(|b| &b.path) != previous.as_ref() {
            clear_code(app);
        }
        state.backups = items;
    }
}

fn clear_code(app: &AppWindow) {
    let p = port(app);
    p.set_code_entry("".into());
    p.set_code_ok(false);
    p.set_code_hint("".into());
}

fn update_target(app: &AppWindow, state: &State) {
    let warning = chosen_profile(state, port(app).get_target_index())
        .map(|p| flow::cloud_folders(&p).join("\n"))
        .unwrap_or_default();
    port(app).set_cloud_warning(warning.into());
    port(app).set_allow_cloud(false);
}

fn this_computer() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .or_else(|| {
            std::fs::read_to_string("/etc/hostname")
                .ok()
                .map(|h| h.trim().to_string())
        })
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "this computer".into())
}

/// Connect profile-port's screens. The returned timer re-reads the drives
/// every two seconds while the tool is open; keep it alive with the window.
pub fn install(app: &AppWindow, stick: &Path) -> Timer {
    let stick: Rc<Path> = Rc::from(stick);
    port(app).set_computer(this_computer().into());

    let state: Shared = Rc::new(RefCell::new(State {
        profiles: flow::profile_choices(&engine::system::list_profiles()),
        ..Default::default()
    }));
    {
        let s = state.borrow();
        set_profiles(app, &s);
        update_target(app, &s);
    }
    refresh_drives(app, &mut state.borrow_mut(), None);

    // Drives come and go: look again every two seconds while this tool is
    // open, except while a job or a question is on screen.
    let timer = Timer::default();
    {
        let (weak, state) = (app.as_weak(), state.clone());
        timer.start(TimerMode::Repeated, Duration::from_secs(2), move || {
            if let Some(app) = weak.upgrade() {
                let p = port(&app);
                if app.get_page() == PAGE
                    && !p.get_busy()
                    && !p.get_awaiting_confirmation()
                    && p.get_confirming_wipe() == 0
                {
                    refresh_drives(&app, &mut state.borrow_mut(), None);
                }
            }
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        port(app).on_refresh(move |select| {
            if let Some(app) = weak.upgrade() {
                let select = (!select.is_empty()).then(|| PathBuf::from(select.as_str()));
                let mut s = state.borrow_mut();
                if select.is_some() {
                    s.last_backup.clone_from(&select);
                }
                refresh_drives(&app, &mut s, select);
            }
        });
    }

    // ------------------------------------------------ picking
    {
        let (weak, state) = (app.as_weak(), state.clone());
        port(app).on_drive_clicked(move |i| {
            if let Some(app) = weak.upgrade() {
                port(&app).set_drive_index(i);
                port(&app).set_backup_index(-1);
                refresh_backups(&app, &mut state.borrow_mut(), None);
            }
        });
    }
    {
        let weak = app.as_weak();
        port(app).on_backup_clicked(move |_| {
            if let Some(app) = weak.upgrade() {
                clear_code(&app);
                port(&app).set_confirming_wipe(0);
            }
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        port(app).on_choose_source_folder(move || {
            if let Some(app) = weak.upgrade() {
                if let Some(i) = pick_folder(
                    &app,
                    &mut state.borrow_mut(),
                    "Choose the folder to back up",
                ) {
                    port(&app).set_source_index(i);
                }
            }
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        port(app).on_target_clicked(move |_| {
            if let Some(app) = weak.upgrade() {
                update_target(&app, &state.borrow());
            }
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        port(app).on_choose_target_folder(move || {
            if let Some(app) = weak.upgrade() {
                let mut s = state.borrow_mut();
                if let Some(i) = pick_folder(&app, &mut s, "Choose the folder to restore into") {
                    port(&app).set_target_index(i);
                    update_target(&app, &s);
                }
            }
        });
    }
    {
        let weak = app.as_weak();
        port(app).on_ticket_edited(move || {
            if let Some(app) = weak.upgrade() {
                let p = port(&app);
                p.set_ticket_hint(flow::ticket_feedback(p.get_ticket().trim()).into());
            }
        });
    }
    {
        let weak = app.as_weak();
        port(app).on_code_edited(move || {
            if let Some(app) = weak.upgrade() {
                let p = port(&app);
                let (ok, hint) = flow::code_feedback(p.get_code_entry().as_str());
                p.set_code_ok(ok);
                p.set_code_hint(hint.into());
            }
        });
    }

    // ------------------------------------------------ back up
    let prepared: Prepared = Arc::new(Mutex::new(None));
    {
        let (weak, state, pending) = (app.as_weak(), state.clone(), prepared.clone());
        port(app).on_prepare_backup(move || {
            let Some(app) = weak.upgrade() else { return };
            let s = state.borrow();
            let p = port(&app);
            let (Some(source), Some(drive)) = (
                chosen_profile(&s, p.get_source_index()),
                selected_drive(&app, &s),
            ) else {
                show_message(
                    &app,
                    "Choose whose files to back up and a drive first",
                    String::new(),
                    false,
                );
                return;
            };
            let ticket = p.get_ticket().trim().to_string();
            p.set_busy(true);
            let (weak, pending) = (weak.clone(), pending.clone());
            // Key derivation (Argon2id) takes a noticeable moment: keep it off
            // the UI thread so the window stays responsive.
            std::thread::spawn(move || {
                let result = flow::prepare(&source, &drive, &ticket).map_err(|e| e.to_string());
                let _ = slint::invoke_from_event_loop(move || {
                    let Some(app) = weak.upgrade() else { return };
                    let p = port(&app);
                    p.set_busy(false);
                    match result {
                        Ok((job, code)) => {
                            p.set_displayed_code(code.to_string().into());
                            p.set_code_stored(false);
                            p.set_awaiting_confirmation(true);
                            *pending.lock().unwrap_or_else(|e| e.into_inner()) = Some((job, code));
                        }
                        Err(e) => show_message(&app, "The backup could not be prepared", e, false),
                    }
                });
            });
        });
    }
    {
        let (weak, pending) = (app.as_weak(), prepared.clone());
        port(app).on_cancel_preparation(move || {
            if let Some(app) = weak.upgrade() {
                let p = port(&app);
                p.set_awaiting_confirmation(false);
                p.set_displayed_code("".into());
                let details = match take_prepared(&pending) {
                    Some((job, _)) => flow::cancel(job),
                    None => "Nothing was copied.".into(),
                };
                show_message(&app, "Backup cancelled", details, true);
                p.invoke_refresh("".into());
            }
        });
    }
    {
        let (weak, stick) = (app.as_weak(), stick.clone());
        port(app).on_confirm_backup(move || {
            let Some(app) = weak.upgrade() else { return };
            let p = port(&app);
            if !p.get_code_stored() {
                return;
            }
            let Some((job, code)) = take_prepared(&prepared) else {
                return;
            };
            p.set_awaiting_confirmation(false);
            p.set_displayed_code("".into());
            run_job(&app, &stick, "Backing up…", move |weak| {
                let report = job
                    .run(
                        &code,
                        &ExportOptions::default(),
                        &mut progress_callback(weak),
                    )
                    .map_err(|e| e.to_string())?;
                let ok = !report.has_issues();
                Ok(Outcome {
                    offer_check: true,
                    select: Some(report.package_dir.clone()),
                    ..Outcome::new(flow::export_summary(&report), ok)
                }
                .logged(
                    format!("Backed up a profile · Ticket {}", report.ticket),
                    log_detail(report.bytes),
                    if ok {
                        LogOutcome::Pending
                    } else {
                        LogOutcome::Warn
                    },
                    if ok {
                        "Not yet checked"
                    } else {
                        "Items need review"
                    },
                ))
            });
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        port(app).on_check_new_backup(move || {
            if let Some(app) = weak.upgrade() {
                let last = state.borrow().last_backup.clone();
                let p = port(&app);
                p.set_result_page(-1);
                p.set_page(2);
                refresh_drives(&app, &mut state.borrow_mut(), last);
                clear_code(&app);
            }
        });
    }

    // ------------------------------------------------ restore, check, continue
    {
        let (weak, state, stick) = (app.as_weak(), state.clone(), stick.clone());
        port(app).on_resume_backup(move || {
            let Some(app) = weak.upgrade() else { return };
            let Some(item) = selected_backup(&app, &state.borrow()) else {
                return;
            };
            let code = port(&app).get_code_entry().to_string();
            run_job(&app, &stick, "Continuing the backup…", move |weak| {
                let code = TransferCode::parse(&code).map_err(|e| e.to_string())?;
                let report = engine::resume_export(
                    &item.path,
                    &code,
                    &ExportOptions::default(),
                    &mut progress_callback(weak),
                )
                .map_err(|e| e.to_string())?;
                let ok = !report.has_issues();
                Ok(Outcome {
                    select: Some(item.path),
                    ..Outcome::new(flow::export_summary(&report), ok)
                }
                .logged(
                    format!("Continued a backup · Ticket {}", report.ticket),
                    log_detail(report.bytes),
                    if ok {
                        LogOutcome::Pending
                    } else {
                        LogOutcome::Warn
                    },
                    if ok {
                        "Not yet checked"
                    } else {
                        "Items need review"
                    },
                ))
            });
        });
    }
    {
        let (weak, state, stick) = (app.as_weak(), state.clone(), stick.clone());
        port(app).on_verify_backup(move || {
            let Some(app) = weak.upgrade() else { return };
            let Some(item) = selected_backup(&app, &state.borrow()) else {
                return;
            };
            let code = port(&app).get_code_entry().to_string();
            run_job(&app, &stick, "Checking the backup…", move |weak| {
                let r = flow::verify_package(&item.path, &code, &mut progress_callback(weak))
                    .map_err(|e| e.to_string())?;
                let ok = r.complete && r.failed.is_empty();
                Ok(Outcome {
                    select: Some(item.path),
                    ..Outcome::new(flow::verify_summary(&r), ok)
                }
                .logged(
                    format!("Checked a backup · {}", item.title),
                    log_detail(r.bytes),
                    if ok {
                        LogOutcome::Ok
                    } else {
                        LogOutcome::Failed
                    },
                    if ok { "Intact" } else { "Problems found" },
                ))
            });
        });
    }
    {
        let (weak, state, stick) = (app.as_weak(), state.clone(), stick.clone());
        port(app).on_restore_backup(move || {
            let Some(app) = weak.upgrade() else { return };
            let s = state.borrow();
            let p = port(&app);
            let (Some(item), Some(target)) = (
                selected_backup(&app, &s),
                chosen_profile(&s, p.get_target_index()),
            ) else {
                show_message(
                    &app,
                    "Choose a backup and where to restore it first",
                    String::new(),
                    false,
                );
                return;
            };
            let code = p.get_code_entry().to_string();
            let allow_cloud = p.get_allow_cloud();
            run_job(&app, &stick, "Restoring…", move |weak| {
                let r = flow::restore_package(
                    &item.path,
                    &target,
                    &code,
                    allow_cloud,
                    &mut progress_callback(weak),
                )
                .map_err(|e| e.to_string())?;
                let ok = r.fully_successful();
                Ok(Outcome {
                    offer_wipe: ok,
                    select: Some(item.path),
                    ..Outcome::new(flow::restore_summary(&r), ok)
                }
                .logged(
                    format!("Restored a profile · {}", item.title),
                    log_detail(r.bytes),
                    if ok { LogOutcome::Ok } else { LogOutcome::Warn },
                    if ok {
                        "Restored and checked"
                    } else {
                        "Review needed"
                    },
                ))
            });
        });
    }

    // ------------------------------------------------ wipe
    {
        let (weak, state) = (app.as_weak(), state.clone());
        port(app).on_begin_wipe(move || {
            let Some(app) = weak.upgrade() else { return };
            let Some(item) = selected_backup(&app, &state.borrow()) else {
                return;
            };
            match flow::wipe_question(&item.path) {
                Ok(question) => {
                    let p = port(&app);
                    p.set_wipe_question(question.into());
                    p.set_wipe_overwrite(false);
                    p.set_confirming_wipe(1);
                }
                Err(e) => show_message(&app, "This backup can't be wiped", e.to_string(), false),
            }
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        port(app).on_begin_wipe_all(move || {
            let Some(app) = weak.upgrade() else { return };
            let s = state.borrow();
            if s.backups.is_empty() {
                return;
            }
            let p = port(&app);
            p.set_wipe_question(flow::wipe_all_question(&s.backups).into());
            p.set_wipe_overwrite(false);
            p.set_confirming_wipe(2);
        });
    }
    {
        let (weak, state, stick) = (app.as_weak(), state.clone(), stick.clone());
        port(app).on_wipe_confirmed(move || {
            let Some(app) = weak.upgrade() else { return };
            let s = state.borrow();
            let p = port(&app);
            let overwrite = p.get_wipe_overwrite();
            let all = p.get_confirming_wipe() == 2;
            clear_code(&app);
            if all {
                let Some(drive) = selected_drive(&app, &s) else {
                    return;
                };
                let count = s.backups.len();
                run_job(&app, &stick, "Wiping all backups…", move |weak| {
                    let (ok, text) =
                        flow::wipe_all(&drive, overwrite, &mut progress_callback(weak));
                    let title = if ok {
                        "Drive ready for the next customer"
                    } else {
                        "Some backups could not be wiped"
                    };
                    Ok(Outcome::new((title.into(), text), ok).logged(
                        "Prepared the drive for the next customer".into(),
                        format!("{count} backup(s) · {}", log_when()),
                        if ok {
                            LogOutcome::Ok
                        } else {
                            LogOutcome::Failed
                        },
                        if ok { "Wiped" } else { "Some not wiped" },
                    ))
                });
            } else {
                let Some(item) = selected_backup(&app, &s) else {
                    return;
                };
                run_job(&app, &stick, "Wiping the backup…", move |weak| {
                    let text =
                        flow::wipe_package(&item.path, overwrite, &mut progress_callback(weak))
                            .map_err(|e| e.to_string())?;
                    Ok(
                        Outcome::new(("Backup wiped from the drive".into(), text), true).logged(
                            format!("Wiped a backup · {}", item.title),
                            log_when(),
                            LogOutcome::Ok,
                            "Wiped",
                        ),
                    )
                });
            }
        });
    }

    timer
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn details_split_into_summary_and_items() {
        assert_eq!(
            split_details("Done.\nNot copied: a\nNot copied: b"),
            ("Done.", "Not copied: a\nNot copied: b")
        );
        assert_eq!(split_details("Done."), ("Done.", ""));
    }

    #[test]
    fn progress_shows_counters_then_the_current_file() {
        let p = Progress {
            files: 12,
            bytes: 2_500_000,
            current: "Documents/a.txt".into(),
        };
        let (stats, current) = progress_lines(&p);
        assert!(stats.starts_with("12 files · "), "{stats}");
        assert_eq!(current, "Documents/a.txt");
    }

    #[test]
    fn overwrite_progress_is_shown_as_is() {
        let p = Progress {
            files: 0,
            bytes: 10,
            current: "Overwriting packs…".into(),
        };
        assert_eq!(
            progress_lines(&p),
            ("Overwriting packs…".to_string(), String::new())
        );
    }
}
