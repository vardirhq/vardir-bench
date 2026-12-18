//! phone-transfer inside Bench. The logic is the phonetransfer-core crate;
//! this module moves values between it and the `Move` global in
//! `ui/phone_transfer.slint`, talks to the phones off the UI thread, and
//! records transfers in the stick's job log.
//!
//! Files pass through `bench-data/phone-transfer/staging` on the stick one at
//! a time and are deleted as soon as they are checked on the new phone.
//! Contacts and text messages go through a helper app installed on both
//! phones for the moment (see `phonetransfer_core::helper`); they pass
//! through memory only, never the stick.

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
    self as core,
    helper::{self, Added, Counts, Helper},
    AdbPhone, DeviceState, Inventory, Kind, Note, PhoneInfo, Report,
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
    /// The old phone's contacts and messages, as the helper counted them, or
    /// why it couldn't.
    extras: Option<(String, Result<Counts, String>)>,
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
            let mut s = state.borrow_mut();
            s.inventory = None;
            s.extras = None;
            drop(s);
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
                s.extras = None;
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
        let read_ok = read.is_ok();
        let weak2 = weak.clone();
        let serial = from.clone();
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
        if !read_ok {
            return;
        }
        // Then contacts and messages, which take the helper.
        let counts = count_extras(&serial);
        let _ = slint::invoke_from_event_loop(move || {
            let Some(app) = weak2.upgrade() else { return };
            let state = shared();
            let mut s = state.borrow_mut();
            if s.from.as_deref() != Some(serial.as_str()) {
                return;
            }
            s.extras = Some((serial, counts));
            drop(s);
            show_extras(&app);
        });
    });
}

/// Install the helper on the old phone just long enough to count.
fn count_extras(serial: &str) -> Result<Counts, String> {
    let adb = bench_adb::locate().ok_or("adb is missing")?;
    let apk = helper::locate_apk().ok_or(
        "Bench's phone helper (helpers/phone-helper.apk) is missing from the stick, \
         so contacts and text messages can't be copied.",
    )?;
    let h = Helper::start(&adb, serial, &apk).map_err(|e| helper_trouble("old", &e))?;
    h.counts().map_err(|e| helper_trouble("old", &e))
}

/// Why the helper couldn't do its part, in words for the technician.
fn helper_trouble(which: &str, e: &std::io::Error) -> String {
    let text = e.to_string();
    if text.contains("INSTALL_FAILED_USER_RESTRICTED") {
        format!(
            "The {which} phone didn't allow Bench's helper app. On Xiaomi phones, \
             turn on \u{201c}Install via USB\u{201d} in Developer options, then reconnect."
        )
    } else if text.contains("INSTALL_FAILED_VERIFICATION_FAILURE")
        || text.contains("INSTALL_FAILED_ABORTED")
    {
        format!(
            "The {which} phone refused Bench's helper app. If it asked about the app on its \
             screen, allow it and try again."
        )
    } else if text.contains("INSTALL_") {
        format!(
            "The {which} phone wouldn't install Bench's helper app ({}).",
            short(&text)
        )
    } else {
        format!(
            "Bench's helper app didn't answer on the {which} phone ({}).",
            short(&text)
        )
    }
}

/// The first line of an error, cut to a readable length.
fn short(text: &str) -> String {
    let line = text.lines().next().unwrap_or("").trim();
    if line.chars().count() > 90 {
        format!("{}…", line.chars().take(90).collect::<String>())
    } else {
        line.to_string()
    }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{} {many}", thousands(n))
    }
}

/// "312 more are in the Google account and 41 in WhatsApp" for the note.
fn elsewhere_text(elsewhere: &[(String, usize)]) -> String {
    let parts: Vec<String> = elsewhere
        .iter()
        .map(|(t, n)| (helper::account_name(t), *n))
        .enumerate()
        .map(|(i, (name, n))| {
            let n = thousands(n);
            match (i, name.as_str()) {
                (0, "Google") => format!("{n} more contacts are in the Google account"),
                (0, _) => format!("{n} more contacts are in {name}"),
                (_, "Google") => format!("{n} in the Google account"),
                _ => format!("{n} in {name}"),
            }
        })
        .collect();
    match parts.as_slice() {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

fn show_extras(app: &AppWindow) {
    let state = shared();
    let s = state.borrow();
    let m = mv(app);
    match &s.extras {
        None => {
            m.set_extras_state(0);
            m.set_extras_note("".into());
        }
        Some((_, Err(why))) => {
            m.set_extras_state(2);
            m.set_contacts_text("not available".into());
            m.set_messages_text("not available".into());
            m.set_has_contacts(false);
            m.set_has_messages(false);
            m.set_copy_contacts(false);
            m.set_copy_messages(false);
            m.set_extras_note(why.as_str().into());
        }
        Some((_, Ok(c))) => {
            m.set_extras_state(1);
            m.set_contacts_text(if c.contacts == 0 {
                "none kept only on the phone".into()
            } else {
                format!("{} kept on the phone", thousands(c.contacts)).into()
            });
            m.set_messages_text(if c.messages == 0 {
                "none".into()
            } else {
                plural(c.messages, "message", "messages").into()
            });
            m.set_has_contacts(c.contacts > 0);
            m.set_has_messages(c.messages > 0);
            m.set_copy_contacts(c.contacts > 0);
            m.set_copy_messages(c.messages > 0);
            let mut note = Vec::new();
            if !c.contacts_elsewhere.is_empty() {
                note.push(format!(
                    "{}; those come back when the customer signs in on the new phone.",
                    elsewhere_text(&c.contacts_elsewhere)
                ));
            }
            note.push("Apps and picture messages (MMS) aren't copied.".into());
            m.set_extras_note(note.join(" ").into());
        }
    }
    drop(s);
    show_selection(app, &state.borrow());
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
    // Ticked when there is something; a greyed-out tick would read as "will be copied".
    let (photos, videos, music) = (
        inv.count(Kind::Photos) > 0,
        inv.count(Kind::Videos) > 0,
        inv.count(Kind::Music) > 0,
    );
    m.set_has_photos(photos);
    m.set_has_videos(videos);
    m.set_has_music(music);
    m.set_copy_photos(photos);
    m.set_copy_videos(videos);
    m.set_copy_music(music);
    m.set_scanned(true);
    drop(s);
    show_extras(app);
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

/// Whether contacts and messages are ticked and there are some to copy.
fn extras_chosen(app: &AppWindow, s: &State) -> (bool, bool) {
    let m = mv(app);
    match &s.extras {
        Some((_, Ok(c))) => (
            m.get_copy_contacts() && c.contacts > 0,
            m.get_copy_messages() && c.messages > 0,
        ),
        _ => (false, false),
    }
}

fn show_selection(app: &AppWindow, s: &State) {
    let Some((_, inv)) = &s.inventory else { return };
    let bytes: u64 = chosen_kinds(app).into_iter().map(|k| inv.bytes(k)).sum();
    let m = mv(app);
    let extras = extras_chosen(app, s);
    let what = match (bytes > 0, extras.0 || extras.1) {
        (true, _) => format!("Copy {} to the new phone", human_bytes(bytes)),
        (false, true) => match extras {
            (true, true) => "Copy contacts and messages".into(),
            (true, false) => "Copy contacts".into(),
            _ => "Copy text messages".into(),
        },
        (false, false) => "Copy to the new phone".into(),
    };
    m.set_button_text(what.into());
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
    let (want_contacts, want_messages) = extras_chosen(app, &s);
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
        let started = Instant::now();
        let say = |stats: &str| {
            let (weak, stats) = (weak.clone(), stats.to_string());
            let _ = slint::invoke_from_event_loop(move || {
                if let Some(app) = weak.upgrade() {
                    let m = mv(&app);
                    m.set_stats(stats.into());
                    m.set_current("".into());
                    m.set_fraction(-1.0);
                }
            });
        };
        let extras = copy_extras(&adb, &from, &to, want_contacts, want_messages, &stop, say);
        let old = AdbPhone {
            adb: adb.clone(),
            serial: from,
        };
        let new = AdbPhone { adb, serial: to };
        let had_files = !files.is_empty();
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
            show_report(&app, &report, &extras, had_files, took);
            let (outcome, text) = log_outcome(&report, &extras);
            // What is on the new phone now, whether copied this time or before.
            let mut detail = Vec::new();
            if had_files {
                detail.push(plural(
                    Report::total(&report.copied) + Report::total(&report.already_there),
                    "file",
                    "files",
                ));
            }
            if let Some(Ok(a)) = &extras.contacts {
                detail.push(plural(a.added + a.already, "contact", "contacts"));
            }
            if let Some(Ok(a)) = &extras.messages {
                detail.push(plural(a.added + a.already, "message", "messages"));
            }
            detail.push(jobs::now_utc());
            let _ = jobs::append(
                &stick,
                &JobRecord {
                    title: format!("Moved to a new phone · {from_title} → {to_title}"),
                    detail: detail.join(" · "),
                    outcome,
                    outcome_text: text,
                },
            );
            app.set_jobs(jobs::recent(&stick));
        });
    });
}

/// How contacts and messages went; None for what wasn't ticked.
#[derive(Default)]
struct Extras {
    contacts: Option<Result<Added, String>>,
    messages: Option<Result<Added, String>>,
    /// The new phone's own SMS app, if the helper couldn't hand its role back.
    sms_app_left: Option<String>,
}

impl Extras {
    fn ok(&self) -> bool {
        let fine = |r: &Option<Result<Added, String>>| {
            r.as_ref()
                .is_none_or(|r| r.as_ref().is_ok_and(|a| a.failed == 0))
        };
        fine(&self.contacts) && fine(&self.messages) && self.sms_app_left.is_none()
    }

    fn any(&self) -> bool {
        self.contacts.is_some() || self.messages.is_some()
    }
}

/// Contacts, then messages: exported by the helper on the old phone and
/// handed straight to the helper on the new one. Both helpers are removed
/// before this returns.
fn copy_extras(
    adb: &core::Adb,
    from: &str,
    to: &str,
    contacts: bool,
    messages: bool,
    stop: &AtomicBool,
    say: impl Fn(&str),
) -> Extras {
    let mut out = Extras::default();
    if !contacts && !messages {
        return out;
    }
    let fail = |out: &mut Extras, why: String| {
        if contacts {
            out.contacts = Some(Err(why.clone()));
        }
        if messages {
            out.messages = Some(Err(why));
        }
    };
    let Some(apk) = helper::locate_apk() else {
        fail(
            &mut out,
            "Bench's phone helper is missing from the stick.".into(),
        );
        return out;
    };
    say("Getting both phones ready for contacts and messages");
    let old = match Helper::start(adb, from, &apk) {
        Ok(h) => h,
        Err(e) => {
            fail(&mut out, helper_trouble("old", &e));
            return out;
        }
    };
    let mut new = match Helper::start(adb, to, &apk) {
        Ok(h) => h,
        Err(e) => {
            fail(&mut out, helper_trouble("new", &e));
            return out;
        }
    };
    if contacts {
        say("Copying contacts");
        out.contacts = Some(
            old.export_contacts()
                .and_then(|c| new.import_contacts(&c))
                .map_err(|e| helper_trouble("new", &e)),
        );
    }
    if messages && !stop.load(Ordering::SeqCst) {
        say("Copying text messages");
        out.messages = Some(
            old.export_messages()
                .and_then(|m| new.import_messages(&m))
                .map_err(|e| match helper::refusal_code(&e) {
                    Some("not-sms-app") => "The new phone didn't let Bench write text messages. \
                                            Some phones only allow it after the setup wizard is finished."
                        .to_string(),
                    _ => helper_trouble("new", &e),
                }),
        );
    }
    out.sms_app_left = new.sms_app_to_restore().map(str::to_string);
    drop((old, new));
    out
}

fn log_outcome(r: &Report, extras: &Extras) -> (LogOutcome, String) {
    let failed = Report::total(&r.failed);
    if r.complete() && extras.ok() {
        (LogOutcome::Ok, "All checked".into())
    } else if r.stopped && failed == 0 {
        (LogOutcome::Warn, "Stopped".into())
    } else if r.complete() {
        (LogOutcome::Warn, "Some not copied".into())
    } else if Report::total(&r.copied) + Report::total(&r.already_there) == 0 {
        (LogOutcome::Failed, "Nothing copied".into())
    } else {
        (
            LogOutcome::Warn,
            format!("{} not copied", thousands(failed)),
        )
    }
}

/// "24 contacts copied, 3 were already there." and the like.
fn extras_sentence(what: (&str, &str), result: &Option<Result<Added, String>>) -> Option<String> {
    let (one, many) = what;
    Some(match result.as_ref()? {
        Err(why) => format!("{} weren't copied. {why}", capitalized(many)),
        Ok(a) => {
            let mut t = if a.added == 0 && a.already > 0 {
                format!(
                    "All {} were already on the new phone.",
                    plural(a.already, one, many)
                )
            } else {
                let mut t = format!("{} copied", capitalized(&plural(a.added, one, many)));
                if a.already > 0 {
                    t.push_str(&format!("; {} already there", thousands(a.already)));
                }
                t + "."
            };
            if a.failed > 0 {
                t.push_str(&format!(" {} couldn't be saved.", thousands(a.failed)));
            }
            t
        }
    })
}

fn capitalized(s: &str) -> String {
    let mut c = s.chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

fn show_report(app: &AppWindow, r: &Report, extras: &Extras, had_files: bool, took: Duration) {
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

    let title = if r.stopped && !had_files {
        "Stopped".to_string()
    } else if r.stopped {
        format!("Stopped after {}", files(copied + there + failed))
    } else if extras.any() && !had_files && extras.ok() {
        match (&extras.contacts, &extras.messages) {
            (Some(_), Some(_)) => "Contacts and messages copied".into(),
            (Some(_), None) => "Contacts copied".into(),
            _ => "Text messages copied".into(),
        }
    } else if extras.any() && r.complete() && extras.ok() {
        "Everything is on the new phone".into()
    } else if extras.any() && !extras.ok() {
        "Not everything was copied".into()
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
    text.extend(extras_sentence(("contact", "contacts"), &extras.contacts));
    text.extend(extras_sentence(
        ("text message", "text messages"),
        &extras.messages,
    ));
    if let Some(app_id) = &extras.sms_app_left {
        text.push(format!(
            "The new phone's messaging app ({app_id}) didn't get its place back: \
             open Settings › Apps › Default apps › SMS app on the new phone and choose it."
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

    m.set_result_ok(r.complete() && extras.ok());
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
        let none = Extras::default();
        assert_eq!(log_outcome(&r, &none).0, LogOutcome::Ok);
        let refused = Extras {
            messages: Some(Err("no".into())),
            ..Extras::default()
        };
        assert_eq!(log_outcome(&r, &refused).1, "Some not copied");
        r.failed.insert(Kind::Videos, 1);
        assert_eq!(log_outcome(&r, &none).1, "1 not copied");
        let stopped = Report {
            stopped: true,
            ..Report::default()
        };
        assert_eq!(log_outcome(&stopped, &none).1, "Stopped");
    }

    #[test]
    fn contacts_and_messages_read_naturally() {
        let done = |added, already| {
            Some(Ok(Added {
                added,
                already,
                failed: 0,
            }))
        };
        assert_eq!(
            extras_sentence(("contact", "contacts"), &done(2, 1)).unwrap(),
            "2 contacts copied; 1 already there."
        );
        assert_eq!(
            extras_sentence(("contact", "contacts"), &done(0, 3)).unwrap(),
            "All 3 contacts were already on the new phone."
        );
        assert_eq!(
            extras_sentence(("text message", "text messages"), &done(1, 0)).unwrap(),
            "1 text message copied."
        );
        assert_eq!(extras_sentence(("contact", "contacts"), &None), None);
        assert_eq!(
            elsewhere_text(&[("com.google".into(), 312), ("com.whatsapp".into(), 41)]),
            "312 more contacts are in the Google account and 41 in WhatsApp"
        );
    }
}
