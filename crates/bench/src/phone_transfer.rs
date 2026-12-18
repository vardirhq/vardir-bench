//! phone-transfer inside Bench. The logic is the phonetransfer-core crate;
//! this module moves values between it and the `Move` global in
//! `ui/phone_transfer.slint`, talks to the phones off the UI thread, and
//! records transfers in the stick's job log.
//!
//! Files pass through `bench-data/phone-transfer/staging` on the stick one at
//! a time and are deleted as soon as they are checked on the new phone.

use std::{
    cell::RefCell,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

use phonetransfer_core::{
    self as core, AdbPhone, DeviceState, Inventory, Kind, Note, PhoneInfo, Report,
};
use profileport_flow::human_bytes;
use slint::{ComponentHandle, ModelRc, Timer, TimerMode, VecModel};

use crate::{
    jobs::{self, JobRecord, Outcome as LogOutcome},
    AppWindow, Move, PhoneRow, Status,
};

/// The page name Bench's window uses for this tool.
const PAGE: &str = "phone-transfer";

fn mv(app: &AppWindow) -> Move<'_> {
    app.global::<Move>()
}

/// UI thread only.
#[derive(Default)]
struct State {
    phones: Vec<PhoneInfo>,
    /// The phones adb saw last time, to notice a change.
    signature: Option<String>,
    looking: bool,
    from: Option<String>,
    to: Option<String>,
    /// The old phone's files, and whose they are.
    inventory: Option<(String, Inventory)>,
    /// The new phone's free space.
    to_free: Option<u64>,
    stop: Arc<AtomicBool>,
}

type Shared = Rc<RefCell<State>>;

thread_local! {
    static SHARED: Shared = Rc::default();
}

fn shared() -> Shared {
    SHARED.with(Rc::clone)
}

/// Keeps looking for phones as long as it's kept.
pub fn install(app: &AppWindow, stick: &Path) -> Timer {
    let staging = stick
        .join("bench-data")
        .join("phone-transfer")
        .join("staging");
    // Left over from a transfer that was cut off, e.g. by pulling the stick.
    let _ = std::fs::remove_dir_all(&staging);
    let stick: Rc<Path> = Rc::from(stick);

    let timer = Timer::default();
    {
        let weak = app.as_weak();
        timer.start(TimerMode::Repeated, Duration::from_secs(2), move || {
            let Some(app) = weak.upgrade() else { return };
            let m = mv(&app);
            if app.get_page() == PAGE
                && !m.get_busy()
                && !m.get_showing_result()
                && !shared().borrow().looking
            {
                look(&app);
            }
        });
    }

    let m = mv(app);
    {
        let weak = app.as_weak();
        m.on_from_clicked(move |i| {
            let Some(app) = weak.upgrade() else { return };
            let state = shared();
            let mut s = state.borrow_mut();
            let picked = s.phones.get(i as usize).map(|p| p.serial.clone());
            // Picking the new phone as the old one swaps them.
            if picked == s.to {
                s.to = s.from.take();
            }
            s.from = picked;
            // With exactly two phones, the other one is the new one.
            if s.phones.len() == 2 && s.to.is_none() {
                s.to = s.phones.get(1 - i as usize).map(|p| p.serial.clone());
            }
            show_phones(&app, &s);
            drop(s);
            choice_changed(&app);
        });
    }
    {
        let weak = app.as_weak();
        m.on_to_clicked(move |i| {
            let Some(app) = weak.upgrade() else { return };
            let state = shared();
            let mut s = state.borrow_mut();
            let picked = s.phones.get(i as usize).map(|p| p.serial.clone());
            if picked == s.from {
                s.from = s.to.take();
            }
            s.to = picked;
            show_phones(&app, &s);
            drop(s);
            choice_changed(&app);
        });
    }
    {
        let weak = app.as_weak();
        m.on_selection_changed(move || {
            if let Some(app) = weak.upgrade() {
                show_selection(&app, &shared().borrow());
            }
        });
    }
    {
        let (weak, stick) = (app.as_weak(), stick.clone());
        let staging = staging.clone();
        m.on_start(move || {
            if let Some(app) = weak.upgrade() {
                start(&app, &stick, &staging);
            }
        });
    }
    {
        let weak = app.as_weak();
        m.on_stop(move || {
            let Some(app) = weak.upgrade() else { return };
            shared().borrow().stop.store(true, Ordering::SeqCst);
            mv(&app).set_stopping(true);
        });
    }
    {
        let weak = app.as_weak();
        m.on_done(move || {
            let Some(app) = weak.upgrade() else { return };
            mv(&app).set_showing_result(false);
            // Look at the old phone again, so a second run starts from fresh counts.
            let state = shared();
            state.borrow_mut().inventory = None;
            choice_changed(&app);
        });
    }
    timer
}

/// Ask adb which phones are connected; name them if that changed.
fn look(app: &AppWindow) {
    shared().borrow_mut().looking = true;
    let known = shared().borrow().signature.clone();
    let weak = app.as_weak();
    std::thread::spawn(move || {
        let Some(adb) = bench_adb::locate() else {
            let _ = slint::invoke_from_event_loop(move || {
                shared().borrow_mut().looking = false;
                if let Some(app) = weak.upgrade() {
                    let m = mv(&app);
                    m.set_no_adb(true);
                    m.set_looking(false);
                }
            });
            return;
        };
        let signature = adb
            .devices()
            .map(|ds| {
                ds.iter()
                    .map(|d| format!("{}:{:?}", d.serial, d.state))
                    .collect::<Vec<_>>()
                    .join("|")
            })
            .unwrap_or_default();
        let phones =
            (known.as_ref() != Some(&signature)).then(|| core::phones(&adb).unwrap_or_default());
        let _ = slint::invoke_from_event_loop(move || {
            let state = shared();
            let mut s = state.borrow_mut();
            s.looking = false;
            let Some(app) = weak.upgrade() else { return };
            mv(&app).set_looking(false);
            let Some(phones) = phones else { return };
            s.signature = Some(signature);
            s.phones = phones;
            // A phone that left can't stay chosen.
            let ready = |serial: &Option<String>| {
                serial.as_ref().is_some_and(|x| {
                    s.phones
                        .iter()
                        .any(|p| &p.serial == x && p.state == DeviceState::Ready)
                })
            };
            let (from_ok, to_ok) = (ready(&s.from), ready(&s.to));
            if !from_ok {
                s.from = None;
                s.inventory = None;
            }
            if !to_ok {
                s.to = None;
            }
            show_phones(&app, &s);
            drop(s);
            choice_changed(&app);
        });
    });
}

fn show_phones(app: &AppWindow, s: &State) {
    let rows: Vec<PhoneRow> = s
        .phones
        .iter()
        .map(|p| {
            let (status, text, ready) = match p.state {
                DeviceState::Ready => (Status::Ok, "Ready", true),
                DeviceState::Unauthorized => (Status::Warn, "Allow this PC on the phone", false),
                _ => (Status::Idle, "Not answering; reconnect it", false),
            };
            let android = if p.android.is_empty() {
                String::new()
            } else {
                format!("Android {} · ", p.android)
            };
            PhoneRow {
                title: p.title.clone().into(),
                subtitle: format!("{android}{}", core::masked_serial(&p.serial)).into(),
                status,
                status_text: text.into(),
                ready,
            }
        })
        .collect();
    let index = |serial: &Option<String>| {
        serial
            .as_ref()
            .and_then(|x| s.phones.iter().position(|p| &p.serial == x))
            .map_or(-1, |i| i as i32)
    };
    let m = mv(app);
    m.set_phones(ModelRc::from(Rc::new(VecModel::from(rows))));
    m.set_from_index(index(&s.from));
    m.set_to_index(index(&s.to));
}

/// The phones chosen changed: read what the old one has, and the new one's
/// free space, unless that's already known.
fn choice_changed(app: &AppWindow) {
    let state = shared();
    let s = state.borrow();
    let m = mv(app);
    let (Some(from), Some(to)) = (s.from.clone(), s.to.clone()) else {
        m.set_scanned(false);
        return;
    };
    if s.inventory
        .as_ref()
        .is_some_and(|(serial, _)| serial == &from)
    {
        drop(s);
        show_inventory(app);
        return;
    }
    drop(s);
    m.set_scanning(true);
    m.set_scanned(false);
    m.set_scan_error("".into());
    let weak = app.as_weak();
    std::thread::spawn(move || {
        let read = bench_adb::locate()
            .ok_or_else(|| "adb is missing".to_string())
            .and_then(|adb| {
                let old = AdbPhone {
                    adb: adb.clone(),
                    serial: from.clone(),
                };
                let new = AdbPhone { adb, serial: to };
                let inventory = core::inventory(&old).map_err(|e| e.to_string())?;
                Ok((inventory, core::Phone::free_bytes(&new)))
            });
        let _ = slint::invoke_from_event_loop(move || {
            let Some(app) = weak.upgrade() else { return };
            let m = mv(&app);
            m.set_scanning(false);
            match read {
                Ok((inventory, free)) => {
                    let state = shared();
                    let mut s = state.borrow_mut();
                    s.inventory = Some((from, inventory));
                    s.to_free = free;
                    drop(s);
                    show_inventory(&app);
                }
                Err(e) => m.set_scan_error(format!("Couldn't read the old phone: {e}").into()),
            }
        });
    });
}

fn files_text(count: usize, bytes: u64) -> String {
    match count {
        0 => "none found".into(),
        1 => format!("1 file · {}", human_bytes(bytes)),
        n => format!("{} files · {}", thousands(n), human_bytes(bytes)),
    }
}

/// 1204 as "1,204".
fn thousands(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn show_inventory(app: &AppWindow) {
    let state = shared();
    let s = state.borrow();
    let Some((_, inv)) = &s.inventory else { return };
    let m = mv(app);
    m.set_photos_text(files_text(inv.count(Kind::Photos), inv.bytes(Kind::Photos)).into());
    m.set_videos_text(files_text(inv.count(Kind::Videos), inv.bytes(Kind::Videos)).into());
    m.set_music_text(files_text(inv.count(Kind::Music), inv.bytes(Kind::Music)).into());
    m.set_has_photos(inv.count(Kind::Photos) > 0);
    m.set_has_videos(inv.count(Kind::Videos) > 0);
    m.set_has_music(inv.count(Kind::Music) > 0);
    m.set_scanned(true);
    show_selection(app, &s);
}

fn chosen_kinds(app: &AppWindow) -> Vec<Kind> {
    let m = mv(app);
    [
        (Kind::Photos, m.get_copy_photos()),
        (Kind::Videos, m.get_copy_videos()),
        (Kind::Music, m.get_copy_music()),
    ]
    .into_iter()
    .filter_map(|(k, on)| on.then_some(k))
    .collect()
}

fn show_selection(app: &AppWindow, s: &State) {
    let Some((_, inv)) = &s.inventory else { return };
    let bytes: u64 = chosen_kinds(app).into_iter().map(|k| inv.bytes(k)).sum();
    let m = mv(app);
    m.set_selected_size(human_bytes(bytes).into());
    // Files already on the new phone take no room, so this is cautious.
    m.set_space_warning(match s.to_free {
        Some(free) if free < bytes => format!(
            "The new phone has {} free and this is {}. Untick something, or free up room on the new phone.",
            human_bytes(free),
            human_bytes(bytes)
        )
        .into(),
        _ => "".into(),
    });
}

fn start(app: &AppWindow, stick: &Rc<Path>, staging: &Path) {
    let state = shared();
    let s = state.borrow();
    let (Some(from), Some(to), Some((_, inv))) =
        (s.from.clone(), s.to.clone(), s.inventory.as_ref())
    else {
        return;
    };
    let kinds = chosen_kinds(app);
    let files: Vec<core::RemoteFile> = inv
        .files
        .iter()
        .filter(|f| kinds.contains(&f.kind))
        .cloned()
        .collect();
    let title = |serial: &str| {
        s.phones
            .iter()
            .find(|p| p.serial == serial)
            .map_or_else(String::new, |p| p.title.clone())
    };
    let (from_title, to_title) = (title(&from), title(&to));
    s.stop.store(false, Ordering::SeqCst);
    let stop = s.stop.clone();
    drop(s);

    let m = mv(app);
    m.set_busy(true);
    m.set_stopping(false);
    m.set_showing_result(true);
    m.set_stats("Starting".into());
    m.set_fraction(-1.0);
    m.set_current("".into());

    let (weak, stick, staging) = (
        app.as_weak(),
        PathBuf::from(&**stick),
        staging.to_path_buf(),
    );
    std::thread::spawn(move || {
        let Some(adb) = bench_adb::locate() else {
            return;
        };
        let old = AdbPhone {
            adb: adb.clone(),
            serial: from,
        };
        let new = AdbPhone { adb, serial: to };
        let started = Instant::now();
        let mut last_shown = Instant::now() - Duration::from_secs(1);
        let progress_weak = weak.clone();
        let report = core::transfer(&old, &new, &files, &staging, &stop, |p| {
            // Often enough to look alive, not so often the screen can't keep up.
            if last_shown.elapsed() < Duration::from_millis(150) && p.files_done < p.files_total {
                return;
            }
            last_shown = Instant::now();
            let stats = format!(
                "{} of {} files · {} of {}",
                thousands(p.files_done),
                thousands(p.files_total),
                human_bytes(p.bytes_done),
                human_bytes(p.bytes_total)
            );
            let current = p.current.clone();
            let fraction = if p.bytes_total > 0 {
                p.bytes_done as f32 / p.bytes_total as f32
            } else {
                -1.0
            };
            let weak = progress_weak.clone();
            let _ = slint::invoke_from_event_loop(move || {
                if let Some(app) = weak.upgrade() {
                    let m = mv(&app);
                    m.set_stats(stats.into());
                    m.set_current(current.into());
                    m.set_fraction(fraction);
                }
            });
        });
        let took = started.elapsed();
        let _ = slint::invoke_from_event_loop(move || {
            let Some(app) = weak.upgrade() else { return };
            show_report(&app, &report, took);
            let (outcome, text) = log_outcome(&report);
            let _ = jobs::append(
                &stick,
                &JobRecord {
                    title: format!("Moved to a new phone · {from_title} → {to_title}"),
                    // Files on the new phone and checked, whether copied now or before.
                    detail: format!(
                        "{} files · {}",
                        thousands(
                            Report::total(&report.copied) + Report::total(&report.already_there)
                        ),
                        jobs::now_utc()
                    ),
                    outcome,
                    outcome_text: text,
                },
            );
            app.set_jobs(jobs::recent(&stick));
        });
    });
}

fn log_outcome(r: &Report) -> (LogOutcome, String) {
    let failed = Report::total(&r.failed);
    if r.complete() {
        (LogOutcome::Ok, "All checked".into())
    } else if r.stopped && failed == 0 {
        (LogOutcome::Warn, "Stopped".into())
    } else if Report::total(&r.copied) + Report::total(&r.already_there) == 0 {
        (LogOutcome::Failed, "Nothing copied".into())
    } else {
        (
            LogOutcome::Warn,
            format!("{} not copied", thousands(failed)),
        )
    }
}

fn show_report(app: &AppWindow, r: &Report, took: Duration) {
    let m = mv(app);
    m.set_busy(false);
    let (copied, there, failed) = (
        Report::total(&r.copied),
        Report::total(&r.already_there),
        Report::total(&r.failed),
    );
    let files = |n: usize| {
        if n == 1 {
            "1 file".to_string()
        } else {
            format!("{} files", thousands(n))
        }
    };

    let title = if r.stopped {
        format!("Stopped after {}", files(copied + there + failed))
    } else if copied == 0 && failed == 0 && there > 0 {
        format!("All {} were already on the new phone", files(there))
    } else if failed == 0 {
        format!("{} copied and checked", files(copied + there))
    } else {
        format!(
            "{} copied, {} not",
            files(copied + there),
            thousands(failed)
        )
    };
    let kinds: Vec<String> = Kind::ALL
        .into_iter()
        .filter_map(|k| {
            let n = r.copied.get(&k).copied().unwrap_or(0)
                + r.already_there.get(&k).copied().unwrap_or(0);
            let what = match k {
                Kind::Music => "music files",
                _ => k.noun(),
            };
            (n > 0).then(|| format!("{} {what}", thousands(n)))
        })
        .collect();
    let mut text = Vec::new();
    if !kinds.is_empty() {
        let verb = if copied == 0 {
            "checked"
        } else {
            "on the new phone"
        };
        text.push(format!(
            "{} {verb}, in {}.",
            kinds.join(", "),
            minutes(took)
        ));
    }
    if there > 0 && copied > 0 {
        text.push(format!(
            "{} of them were already there, and were checked.",
            thousands(there)
        ));
    }
    if r.stopped {
        text.push("Start again to carry on: what's already copied is skipped.".into());
    }
    if copied > 0 {
        text.push("New photos can take a few minutes to show in Gallery.".into());
    }
    text.push("When you're done, turn off USB debugging on both phones.".into());

    let items: Vec<String> = r
        .notes
        .iter()
        .map(|n| match n {
            Note::Renamed { from, to } => format!("Renamed, the name was taken: {from} → {to}"),
            Note::Failed { rel, reason } => format!("Not copied: {rel}: {reason}"),
        })
        .collect();

    m.set_result_ok(r.complete());
    m.set_result_title(title.into());
    m.set_result_text(text.join(" ").into());
    m.set_result_items(items.join("\n").into());
}

fn minutes(d: Duration) -> String {
    match d.as_secs() {
        0..=59 => "under a minute".into(),
        60..=119 => "1 minute".into(),
        s => format!("{} minutes", s / 60),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_read_naturally() {
        assert_eq!(thousands(7), "7");
        assert_eq!(thousands(1204), "1,204");
        assert_eq!(thousands(1_204_000), "1,204,000");
        assert_eq!(files_text(0, 0), "none found");
        assert_eq!(minutes(Duration::from_secs(30)), "under a minute");
        assert_eq!(minutes(Duration::from_secs(600)), "10 minutes");
    }

    #[test]
    fn the_job_log_says_how_it_ended() {
        let mut r = Report::default();
        r.copied.insert(Kind::Photos, 3);
        assert_eq!(log_outcome(&r).0, LogOutcome::Ok);
        r.failed.insert(Kind::Videos, 1);
        assert_eq!(log_outcome(&r).1, "1 not copied");
        let stopped = Report {
            stopped: true,
            ..Report::default()
        };
        assert_eq!(log_outcome(&stopped).1, "Stopped");
    }
}
