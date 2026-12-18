//! Cleanroom inside Bench. The logic is the cleanroom-core crate; this module
//! moves values between it and the `Clean` global in `ui/cleanroom.slint`,
//! talks to adb off the UI thread, and records cleanups in the stick's job
//! log.
//!
//! Everything Cleanroom writes stays on the stick under
//! `bench-data/cleanroom`: settings, reports, the app-name cache and adb's key.
//! The adb server Bench starts is stopped again when Bench closes.

use std::{
    cell::RefCell,
    collections::BTreeSet,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

use cleanroom_core::{
    backend,
    models::{
        app::AppBootstrap,
        device::{DeviceStatus, DeviceSummary},
        package::{InstalledPackageRecord, PackageScope},
        report::{PdfExportLanguage, ReportSummary},
    },
    services::{adb::runner, paths},
};
use slint::{ComponentHandle, ModelRc, Timer, TimerMode, VecModel};

use crate::{
    jobs::{self, JobRecord, Outcome as LogOutcome},
    AppItem, AppWindow, Clean, PhoneItem, ReportItem, Status,
};

/// The page name Bench's window uses for this tool.
const PAGE: &str = "cleanroom";

/// Stages, as `Clean.stage` numbers them.
mod stage {
    pub const NO_ADB: i32 = 1;
    pub const NO_PHONE: i32 = 2;
    pub const NOT_ALLOWED: i32 = 3;
    pub const CHOOSE: i32 = 4;
    pub const SCANNING: i32 = 5;
    pub const LISTED: i32 = 6;
}

/// Tabs, as `Clean.page` numbers them.
mod tab {
    pub const FLAGGED: i32 = 0;
    pub const ADVISORY: i32 = 1;
}

fn clean(app: &AppWindow) -> Clean<'_> {
    app.global::<Clean>()
}

fn model<T: Clone + 'static>(items: Vec<T>) -> ModelRc<T> {
    ModelRc::from(Rc::new(VecModel::from(items)))
}

/// What the rows on screen stand for. UI thread only.
#[derive(Default)]
struct State {
    devices: Vec<DeviceSummary>,
    packages: Vec<InstalledPackageRecord>,
    /// Indexes into `packages` of the rows shown, in order.
    shown: Vec<usize>,
    picked: BTreeSet<String>,
    reports: Vec<ReportSummary>,
    /// The phones adb saw last time, to notice a change.
    signature: Option<String>,
    /// A look at adb is running on another thread.
    looking: bool,
    /// The report the last cleanup wrote.
    latest_report: Option<String>,
}

type Shared = Rc<RefCell<State>>;

thread_local! {
    /// The UI thread's state. Work done on other threads reaches it by
    /// posting back to the event loop, which runs on that thread.
    static SHARED: Shared = Rc::default();
}

fn shared() -> Shared {
    SHARED.with(Rc::clone)
}

/// Keeps Cleanroom running while Bench is open; stops adb's server, if Bench
/// started it, when dropped.
pub struct Session {
    _timer: Timer,
    started_server: Arc<AtomicBool>,
}

impl Drop for Session {
    fn drop(&mut self) {
        if self.started_server.load(Ordering::SeqCst) {
            if let Some(adb) = runner::AdbRunner::detect() {
                let _ = adb.kill_server();
            }
        }
    }
}

pub fn install(app: &AppWindow, stick: &Path) -> Session {
    let data = stick.join("bench-data").join("cleanroom");
    paths::set_data_root(data.clone());
    runner::set_adb_home(data.join("adb"));
    // Next to Bench on the stick: platform-tools/<os>/adb.
    runner::set_bundled_resource_dir(Some(stick.join("platform-tools")));

    let stick: Rc<Path> = Rc::from(stick);
    let state = shared();
    let started_server = Arc::new(AtomicBool::new(false));

    // Look at the phones every two seconds while this tool is open and
    // nothing is in progress. Nothing touches adb before Cleanroom is opened.
    let timer = Timer::default();
    {
        let (weak, state, started) = (app.as_weak(), state.clone(), started_server.clone());
        timer.start(TimerMode::Repeated, Duration::from_secs(2), move || {
            let Some(app) = weak.upgrade() else { return };
            let c = clean(&app);
            if app.get_page() == PAGE && !c.get_locked() && !state.borrow().looking {
                look(&app, &state, &started);
            }
        });
    }

    let c = clean(app);
    {
        let (weak, state) = (app.as_weak(), state.clone());
        c.on_phone_clicked(move |i| {
            let Some(app) = weak.upgrade() else { return };
            let serial = state
                .borrow()
                .devices
                .get(i as usize)
                .map(|d| d.serial.clone());
            backend::set_active_device_sync(serial);
            // Forget the signature, so the next look reads the apps again.
            state.borrow_mut().signature = None;
            clean(&app).set_stage(stage::SCANNING);
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        c.on_app_toggled(move |i| {
            let Some(app) = weak.upgrade() else { return };
            let mut s = state.borrow_mut();
            let Some(&index) = s.shown.get(i as usize) else {
                return;
            };
            let package = &s.packages[index];
            if package.protected_package {
                return;
            }
            let name = package.package_name.clone();
            if !s.picked.remove(&name) {
                s.picked.insert(name);
            }
            show_apps(&app, &mut s);
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        c.on_show_changed(move || {
            if let Some(app) = weak.upgrade() {
                show_apps(&app, &mut state.borrow_mut());
            }
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        c.on_page_changed(move || {
            if let Some(app) = weak.upgrade() {
                show_apps(&app, &mut state.borrow_mut());
            }
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        c.on_select_flagged(move || {
            let Some(app) = weak.upgrade() else { return };
            let mut s = state.borrow_mut();
            let flagged: Vec<String> = s
                .packages
                .iter()
                .filter(|p| is_flagged(p))
                .map(|p| p.package_name.clone())
                .collect();
            s.picked.extend(flagged);
            show_apps(&app, &mut s);
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        c.on_clear_selection(move || {
            let Some(app) = weak.upgrade() else { return };
            let mut s = state.borrow_mut();
            s.picked.clear();
            show_apps(&app, &mut s);
        });
    }
    {
        let weak = app.as_weak();
        c.on_open_home_settings(move || {
            let weak = weak.clone();
            std::thread::spawn(move || {
                let result = backend::open_launcher_recovery_settings_sync("home".into());
                let _ = slint::invoke_from_event_loop(move || {
                    if let (Some(app), Err(e)) = (weak.upgrade(), result) {
                        let c = clean(&app);
                        c.set_saved_ok(false);
                        c.set_saved_note(
                            format!("Couldn't open settings on the phone: {e}").into(),
                        );
                    }
                });
            });
        });
    }
    {
        let (weak, state, stick) = (app.as_weak(), state.clone(), stick.clone());
        c.on_remove_confirmed(move || {
            let Some(app) = weak.upgrade() else { return };
            remove_picked(&app, &state, &stick);
        });
    }
    {
        let (weak, state) = (app.as_weak(), state.clone());
        c.on_save_report(move |language, latest| {
            let Some(app) = weak.upgrade() else { return };
            let s = state.borrow();
            let id = if latest {
                s.latest_report.clone()
            } else {
                let i = clean(&app).get_report_index();
                s.reports.get(i as usize).map(|r| r.id.clone())
            };
            let Some(id) = id else { return };
            let language = if language == "no" {
                PdfExportLanguage::No
            } else {
                PdfExportLanguage::En
            };
            let saved = backend::export_cleanup_report_pdf_sync(id, language);
            let c = clean(&app);
            c.set_saved_ok(saved.success);
            c.set_saved_note(
                match (saved.success, saved.path) {
                    (true, Some(path)) => format!("Saved {path}"),
                    _ => format!("Not saved: {}", saved.message),
                }
                .into(),
            );
        });
    }
    c.on_open_reports_folder(move || {
        let folder = cleanroom_core::services::settings::effective_export_directory();
        let _ = std::fs::create_dir_all(&folder);
        open_folder(&folder);
    });
    {
        let (weak, state) = (app.as_weak(), state.clone());
        c.on_result_done(move || {
            let Some(app) = weak.upgrade() else { return };
            let c = clean(&app);
            c.set_showing_result(false);
            c.set_confirming(false);
            c.set_saved_note("".into());
            // Read the apps again: the list has changed.
            let mut s = state.borrow_mut();
            s.picked.clear();
            s.signature = None;
            c.set_stage(stage::SCANNING);
        });
    }

    Session {
        _timer: timer,
        started_server,
    }
}

/// Ask adb which phones are connected. If that changed since last time, read
/// everything again: the phones, then the apps on the chosen one.
fn look(app: &AppWindow, state: &Shared, started: &Arc<AtomicBool>) {
    state.borrow_mut().looking = true;
    let known = state.borrow().signature.clone();
    let (weak, started) = (app.as_weak(), started.clone());
    std::thread::spawn(move || {
        // A server that is already running belongs to someone else: leave it
        // running when Bench closes.
        if !started.load(Ordering::SeqCst) && !runner::server_running() {
            started.store(true, Ordering::SeqCst);
        }
        let signature = backend::get_device_signature_sync();
        let bootstrap = (known.as_ref() != Some(&signature)).then(backend::get_app_bootstrap_sync);
        let _ = slint::invoke_from_event_loop(move || {
            let Some(app) = weak.upgrade() else { return };
            let state = shared();
            let mut s = state.borrow_mut();
            s.looking = false;
            let Some(bootstrap) = bootstrap else { return };
            s.signature = Some(signature);
            let names = show_bootstrap(&app, &mut s, bootstrap);
            drop(s);
            if !names.is_empty() {
                read_names(&app, names);
            }
        });
    });
}

/// Show what adb found. Returns the packages whose real names are worth
/// reading from the phone: the flagged and the advisory ones.
fn show_bootstrap(app: &AppWindow, s: &mut State, b: AppBootstrap) -> Vec<String> {
    let c = clean(app);
    s.devices = b.devices;
    s.reports = b.reports;
    c.set_reports(model(s.reports.iter().map(report_item).collect()));
    c.set_phones(model(s.devices.iter().map(phone_item).collect()));

    let ready = b
        .device
        .as_ref()
        .filter(|d| matches!(d.status, DeviceStatus::Ready));
    let stage = if b.app.adb_path.is_none() {
        stage::NO_ADB
    } else if b.device_selection_required {
        stage::CHOOSE
    } else if let Some(d) = &b.device {
        match d.status {
            DeviceStatus::Ready => stage::LISTED,
            DeviceStatus::Unauthorized => stage::NOT_ALLOWED,
            DeviceStatus::Disconnected => stage::NO_PHONE,
        }
    } else {
        stage::NO_PHONE
    };
    c.set_stage(stage);
    c.set_stage_text(if b.device.is_some() {
        b.app.connection_message.into()
    } else {
        "".into()
    });

    if let Some(d) = ready {
        c.set_phone_title(device_title(d).into());
        c.set_phone_detail(format!("Android {} · {}", d.android_version, d.serial_masked).into());
    }
    s.packages = if ready.is_some() {
        b.installed_packages
    } else {
        Vec::new()
    };
    // Apps that are gone can't stay picked.
    let present: BTreeSet<&str> = s.packages.iter().map(|p| p.package_name.as_str()).collect();
    s.picked.retain(|name| present.contains(name.as_str()));
    show_apps(app, s);

    s.packages
        .iter()
        .filter(|p| !p.metadata_resolved && (is_flagged(p) || is_advisory(p)))
        .map(|p| p.package_name.clone())
        .collect()
}

/// Read the real names of `packages` from the phone, which means copying each
/// app over USB, so it runs in the background after the list is shown.
fn read_names(app: &AppWindow, packages: Vec<String>) {
    clean(app).set_reading_names(true);
    let weak = app.as_weak();
    std::thread::spawn(move || {
        let found = backend::get_package_metadata_sync(packages);
        let _ = slint::invoke_from_event_loop(move || {
            let Some(app) = weak.upgrade() else { return };
            clean(&app).set_reading_names(false);
            let state = shared();
            let mut s = state.borrow_mut();
            for record in found {
                let Some(name) = record.name else { continue };
                if let Some(p) = s
                    .packages
                    .iter_mut()
                    .find(|p| p.package_name == record.package_name)
                {
                    p.name = name;
                    p.metadata_resolved = true;
                }
            }
            show_apps(&app, &mut s);
        });
    });
}

/// Matches known junk. A protected app never counts: it can't be removed,
/// and the phone's own home screen matches the launcher rules.
fn is_flagged(p: &InstalledPackageRecord) -> bool {
    p.contaminant.is_some() && !p.protected_package
}

/// Not known junk, but showing signs of it.
fn is_advisory(p: &InstalledPackageRecord) -> bool {
    !is_flagged(p) && !p.protected_package && p.suspicion_score > 0
}

fn is_launcher(p: &InstalledPackageRecord) -> bool {
    p.launcher_candidate || p.is_home_package
}

/// The rows for the current tab, flagged and suspicious first.
fn show_apps(app: &AppWindow, s: &mut State) {
    let c = clean(app);
    let page = c.get_page();
    let show_system = c.get_show_system();
    let user = |p: &InstalledPackageRecord| matches!(p.scope, PackageScope::User);

    let mut shown: Vec<usize> = (0..s.packages.len())
        .filter(|&i| {
            let p = &s.packages[i];
            match page {
                tab::FLAGGED => is_flagged(p),
                tab::ADVISORY => is_advisory(p),
                _ => show_system || user(p),
            }
        })
        .collect();
    shown.sort_by(|&a, &b| {
        let (a, b) = (&s.packages[a], &s.packages[b]);
        b.suspicion_score
            .cmp(&a.suspicion_score)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    let rows = shown
        .iter()
        .map(|&i| {
            app_item(
                &s.packages[i],
                s.picked.contains(&s.packages[i].package_name),
            )
        })
        .collect();
    s.shown = shown;
    c.set_apps(model(rows));

    c.set_flagged_count(s.packages.iter().filter(|p| is_flagged(p)).count() as i32);
    c.set_advisory_count(s.packages.iter().filter(|p| is_advisory(p)).count() as i32);
    c.set_all_count(s.packages.iter().filter(|p| show_system || user(p)).count() as i32);

    let picked: Vec<&InstalledPackageRecord> = s
        .packages
        .iter()
        .filter(|p| s.picked.contains(&p.package_name))
        .collect();
    c.set_selected_count(picked.len() as i32);
    c.set_selection_has_launcher(picked.iter().any(|p| is_launcher(p)));
    c.set_selected_names(
        picked
            .iter()
            .map(|p| format!("{}  {}", p.name, p.package_name))
            .collect::<Vec<_>>()
            .join("\n")
            .into(),
    );
}

fn app_item(p: &InstalledPackageRecord, checked: bool) -> AppItem {
    let tag = if p.protected_package {
        "Protected"
    } else if p.is_home_package {
        "Home screen in use"
    } else if p.launcher_candidate {
        "Home screen app"
    } else if !matches!(p.scope, PackageScope::User) {
        "System"
    } else {
        ""
    };
    let (status, status_text) = if is_flagged(p) {
        (Status::Danger, "Flagged")
    } else if is_advisory(p) {
        (Status::Warn, "Worth a look")
    } else {
        (Status::Idle, "")
    };
    let reason = if is_flagged(p) || is_advisory(p) {
        let mut reasons = p.reasons.iter();
        match (reasons.next(), p.reasons.len()) {
            (Some(first), 1) => first.clone(),
            (Some(first), n) => format!("{first} (+{} more)", n - 1),
            (None, _) => String::new(),
        }
    } else {
        String::new()
    };
    AppItem {
        name: p.name.clone().into(),
        package: p.package_name.clone().into(),
        reason: reason.into(),
        tag: tag.into(),
        status,
        status_text: status_text.into(),
        checked,
        locked: p.protected_package,
    }
}

fn device_title(d: &DeviceSummary) -> String {
    let model = d.model.trim();
    let maker = d.manufacturer.trim();
    // Pixels already carry the maker's name in the model.
    if maker.is_empty() || model.to_lowercase().starts_with(&maker.to_lowercase()) {
        model.to_string()
    } else {
        capitalized(&format!("{maker} {model}"))
    }
}

/// "samsung SM-A525F" as "Samsung SM-A525F": phones report their maker in
/// lower case.
fn capitalized(label: &str) -> String {
    let mut chars = label.chars();
    chars
        .next()
        .map(|c| c.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}

/// "2026-12-18T17:17:47.489Z" as "2026-12-18 17:17 UTC".
fn short_time(timestamp: &str) -> String {
    match (timestamp.get(..10), timestamp.get(11..16)) {
        (Some(day), Some(time)) if timestamp.ends_with('Z') => format!("{day} {time} UTC"),
        _ => timestamp.to_string(),
    }
}

/// adb's failure codes in words a technician can act on.
fn plain_failure(message: &str) -> String {
    let known = [
        (
            "DEVICE_POLICY_MANAGER",
            "It's a device admin app. Turn it off under Settings › Security › Device admin apps, then try again.",
        ),
        (
            "DELETE_FAILED_INTERNAL_ERROR",
            "Android refused. It's probably part of the phone's system; disable it in Settings › Apps instead.",
        ),
        (
            "DELETE_FAILED_USER_RESTRICTED",
            "The phone doesn't allow removing apps for this user.",
        ),
        (
            "NOT_INSTALLED",
            "It's no longer on the phone.",
        ),
        (
            "device offline",
            "The phone stopped answering. Check the cable and that the phone is unlocked.",
        ),
    ];
    known
        .iter()
        .find(|(code, _)| message.contains(code))
        .map(|(_, words)| words.to_string())
        .unwrap_or_else(|| message.to_string())
}

fn phone_item(d: &DeviceSummary) -> PhoneItem {
    let (status, text) = match d.status {
        DeviceStatus::Ready => (Status::Ok, "Ready"),
        DeviceStatus::Unauthorized => (Status::Warn, "Allow on the phone"),
        DeviceStatus::Disconnected => (Status::Idle, "Not ready"),
    };
    PhoneItem {
        title: device_title(d).into(),
        subtitle: d.serial_masked.clone().into(),
        status,
        status_text: text.into(),
    }
}

fn report_item(r: &ReportSummary) -> ReportItem {
    ReportItem {
        title: capitalized(&r.device_label).into(),
        subtitle: short_time(&r.timestamp).into(),
        summary: r.summary.replace("->", "→").into(),
    }
}

/// Uninstall the picked apps, then show what happened.
fn remove_picked(app: &AppWindow, state: &Shared, stick: &Rc<Path>) {
    let c = clean(app);
    let names: Vec<String> = state.borrow().picked.iter().cloned().collect();
    if names.is_empty() {
        return;
    }
    let allow_launcher = c.get_launcher_ok();
    c.set_busy(true);
    c.set_showing_result(true);
    c.set_saved_note("".into());

    let labels: Vec<(String, String)> = state
        .borrow()
        .packages
        .iter()
        .map(|p| (p.package_name.clone(), p.name.clone()))
        .collect();
    let (weak, stick) = (app.as_weak(), PathBuf::from(&**stick));
    std::thread::spawn(move || {
        let run = backend::run_cleanup(names, allow_launcher);
        let _ = slint::invoke_from_event_loop(move || {
            let Some(app) = weak.upgrade() else { return };
            let c = clean(&app);
            let label = |package: &str| {
                labels
                    .iter()
                    .find(|(p, _)| p == package)
                    .map(|(_, n)| n.clone())
                    .unwrap_or_else(|| package.to_string())
            };
            let removed = run.results.iter().filter(|r| r.success).count();
            let failed: Vec<String> = run
                .results
                .iter()
                .filter(|r| !r.success)
                .map(|r| {
                    if r.package_name.is_empty() {
                        r.message.clone()
                    } else {
                        format!("{}: {}", label(&r.package_name), plain_failure(&r.message))
                    }
                })
                .collect();
            let (title, text) = result_text(removed, failed.len());
            c.set_result_ok(failed.is_empty());
            c.set_result_title(title.into());
            c.set_result_text(text.into());
            c.set_result_items(failed.join("\n").into());
            c.set_result_has_report(run.report_id.is_some());
            c.set_busy(false);
            c.set_confirming(false);
            shared().borrow_mut().latest_report = run.report_id;

            let outcome = match (removed, failed.len()) {
                (_, 0) => (LogOutcome::Ok, format!("Removed {removed}")),
                (0, _) => (LogOutcome::Failed, "Nothing removed".to_string()),
                (_, f) => (LogOutcome::Warn, format!("{f} not removed")),
            };
            let _ = jobs::append(
                &stick,
                &JobRecord {
                    title: format!("Cleaned a phone · {}", capitalized(&run.device_label)),
                    detail: jobs::now_utc(),
                    outcome: outcome.0,
                    outcome_text: outcome.1,
                },
            );
            app.set_jobs(jobs::recent(&stick));
        });
    });
}

/// The result's title and text for `removed` apps removed and `failed` not.
fn result_text(removed: usize, failed: usize) -> (String, String) {
    let apps = |n: usize| {
        if n == 1 {
            "1 app".to_string()
        } else {
            format!("{n} apps")
        }
    };
    let after = "When you're done, turn off USB debugging on the phone.";
    match (removed, failed) {
        (r, 0) => (format!("{} removed", apps(r)), after.to_string()),
        (0, f) => (
            "Nothing was removed".to_string(),
            format!("{} couldn't be removed; the reasons are below.", apps(f)),
        ),
        (r, f) => (
            format!("{} removed, {f} not", apps(r)),
            format!("The reasons are below. {after}"),
        ),
    }
}

fn open_folder(folder: &Path) {
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let program = "xdg-open";
    let _ = std::process::Command::new(program).arg(folder).spawn();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn results_say_what_was_removed_and_what_was_not() {
        assert_eq!(result_text(1, 0).0, "1 app removed");
        assert_eq!(result_text(3, 0).0, "3 apps removed");
        assert_eq!(result_text(0, 2).0, "Nothing was removed");
        assert_eq!(result_text(2, 1).0, "2 apps removed, 1 not");
        assert!(result_text(2, 0).1.contains("USB debugging"));
    }

    #[test]
    fn report_times_and_failures_read_plainly() {
        assert_eq!(
            short_time("2026-12-18T17:17:47.489511051Z"),
            "2026-12-18 17:17 UTC"
        );
        assert_eq!(short_time("yesterday"), "yesterday");
        assert!(
            plain_failure("Failure [DELETE_FAILED_DEVICE_POLICY_MANAGER]").contains("device admin")
        );
        assert_eq!(plain_failure("something new"), "something new");
    }

    fn device(maker: &str, model: &str) -> DeviceSummary {
        DeviceSummary {
            serial: "R58N".into(),
            manufacturer: maker.into(),
            model: model.into(),
            android_version: "14".into(),
            serial_masked: "R5…8N".into(),
            status: DeviceStatus::Ready,
        }
    }

    #[test]
    fn phone_titles_name_the_maker_once() {
        assert_eq!(
            device_title(&device("samsung", "SM-A525F")),
            "Samsung SM-A525F"
        );
        assert_eq!(
            device_title(&device("Google", "Google Pixel 8")),
            "Google Pixel 8"
        );
        assert_eq!(device_title(&device("", "Pixel 8")), "Pixel 8");
    }
}
