//! phone-transfer's engine, free of any UI: copies photos, videos and music
//! from one Android phone to another over adb.
//!
//! Files go one at a time: off the old phone into a staging folder, onto the
//! new phone into the same folder they came from, then checked by checksum
//! against the old phone's copy, and only then deleted from staging. The
//! staging folder never holds more than one of the customer's files.
//!
//! Nothing on the new phone is overwritten. A file that is already there and
//! identical counts as copied; one that differs is copied next to it under a
//! new name. Running the same transfer again after an interruption therefore
//! carries on where it stopped.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, Read},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};

use sha2::{Digest, Sha256};

pub use bench_adb::{Adb, DeviceState};

pub mod helper;

/// Where shared storage starts on every phone.
const STORAGE: &str = "/sdcard/";

/// What can be copied.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    Photos,
    Videos,
    Music,
}

impl Kind {
    pub const ALL: [Kind; 3] = [Kind::Photos, Kind::Videos, Kind::Music];

    pub fn label(self) -> &'static str {
        match self {
            Kind::Photos => "Photos",
            Kind::Videos => "Videos",
            Kind::Music => "Music",
        }
    }

    /// "photos", for counting.
    pub fn noun(self) -> &'static str {
        match self {
            Kind::Photos => "photos",
            Kind::Videos => "videos",
            Kind::Music => "music",
        }
    }

    /// The folders this kind is looked for in, under shared storage.
    fn roots(self) -> &'static [&'static str] {
        match self {
            Kind::Photos | Kind::Videos => &["DCIM", "Pictures", "Movies", "Download"],
            Kind::Music => &["Music", "Download"],
        }
    }

    fn extensions(self) -> &'static [&'static str] {
        match self {
            Kind::Photos => &[
                "jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "dng",
            ],
            Kind::Videos => &["mp4", "m4v", "mov", "mkv", "webm", "3gp"],
            Kind::Music => &["mp3", "m4a", "aac", "flac", "ogg", "wav", "opus"],
        }
    }

    /// Which kind a file is, by its extension.
    pub fn of(path: &str) -> Option<Kind> {
        let ext = path.rsplit_once('.')?.1.to_ascii_lowercase();
        Kind::ALL
            .into_iter()
            .find(|k| k.extensions().contains(&ext.as_str()))
    }
}

/// A file on a phone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteFile {
    /// Under shared storage, e.g. `DCIM/Camera/IMG_0001.jpg`.
    pub rel: String,
    pub size: u64,
    pub kind: Kind,
}

/// What a phone can do for a transfer. Adb's version is [`AdbPhone`]; tests
/// use a folder.
pub trait Phone {
    /// Every file under `roots` (relative to shared storage), with its size.
    fn list(&self, roots: &[&str]) -> io::Result<Vec<(String, u64)>>;
    fn sha256(&self, rel: &str) -> io::Result<String>;
    fn pull(&self, rel: &str, local: &Path) -> io::Result<()>;
    fn push(&self, local: &Path, rel: &str) -> io::Result<()>;
    fn mkdirs(&self, rel_dir: &str) -> io::Result<()>;
    /// Free space in shared storage.
    fn free_bytes(&self) -> Option<u64>;
    /// Ask the phone to add these files to Gallery and the music library.
    fn announce(&self, rels: &[String]);
}

/// A phone reached through adb.
pub struct AdbPhone {
    pub adb: Adb,
    pub serial: String,
}

impl AdbPhone {
    fn remote(rel: &str) -> String {
        format!("{STORAGE}{rel}")
    }
}

impl Phone for AdbPhone {
    fn list(&self, roots: &[&str]) -> io::Result<Vec<(String, u64)>> {
        let mut found = Vec::new();
        for root in roots {
            // The trailing slash follows /sdcard, which is a link.
            let dir = format!("{STORAGE}{root}/");
            let out = self.adb.shell(
                &self.serial,
                &[
                    "find", &dir, "-type", "f", "-exec", "stat", "-c", "%s %n", "{}", "+",
                ],
            );
            // A folder that doesn't exist is simply empty.
            let Ok(out) = out else { continue };
            found.extend(parse_listing(&out));
        }
        Ok(found)
    }

    fn sha256(&self, rel: &str) -> io::Result<String> {
        let out = self
            .adb
            .shell(&self.serial, &["sha256sum", &Self::remote(rel)])?;
        parse_digest(&out)
            .ok_or_else(|| io::Error::other(format!("no checksum from the phone: {out}")))
    }

    fn pull(&self, rel: &str, local: &Path) -> io::Result<()> {
        self.adb.pull(&self.serial, &Self::remote(rel), local)
    }

    fn push(&self, local: &Path, rel: &str) -> io::Result<()> {
        self.adb.push(&self.serial, local, &Self::remote(rel))
    }

    fn mkdirs(&self, rel_dir: &str) -> io::Result<()> {
        self.adb
            .shell(&self.serial, &["mkdir", "-p", &Self::remote(rel_dir)])
            .map(drop)
    }

    fn free_bytes(&self) -> Option<u64> {
        let out = self.adb.shell(&self.serial, &["df", "-k", STORAGE]).ok()?;
        parse_df_free(&out)
    }

    fn announce(&self, rels: &[String]) {
        // Android 11 and later: one call rescans everything.
        let scanned = self.adb.shell(
            &self.serial,
            &[
                "content",
                "call",
                "--uri",
                "content://media",
                "--method",
                "scan_volume",
                "--arg",
                "external_primary",
            ],
        );
        if scanned.is_ok_and(|out| !out.contains("Exception")) {
            return;
        }
        // Older phones: one broadcast per file.
        for rel in rels {
            let uri = format!("file://{}", Self::remote(rel));
            let _ = self.adb.shell(
                &self.serial,
                &[
                    "am",
                    "broadcast",
                    "-a",
                    "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
                    "-d",
                    &uri,
                ],
            );
        }
    }
}

/// `stat -c '%s %n'` lines, as (path under shared storage, size).
fn parse_listing(out: &str) -> Vec<(String, u64)> {
    out.lines()
        .filter_map(|line| {
            let (size, path) = line.trim_end().split_once(' ')?;
            let rel = path.strip_prefix(STORAGE)?;
            Some((rel.to_string(), size.parse().ok()?))
        })
        .collect()
}

fn parse_digest(out: &str) -> Option<String> {
    out.split_whitespace()
        .find(|t| t.len() == 64 && t.chars().all(|c| c.is_ascii_hexdigit()))
        .map(str::to_ascii_lowercase)
}

/// The "Available" column of `df -k`, in bytes.
fn parse_df_free(out: &str) -> Option<u64> {
    let line = out.lines().last()?;
    let kb: u64 = line.split_whitespace().nth(3)?.parse().ok()?;
    Some(kb * 1024)
}

/// Not the customer's media: app data, thumbnails, the trash and files
/// still being written.
fn worth_copying(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    let name = lower.rsplit('/').next().unwrap_or(&lower);
    !lower.starts_with("android/")
        && !lower.contains("/.thumbnails/")
        && !name.starts_with(".trashed-")
        && !name.starts_with(".pending-")
}

/// What the old phone has of each kind.
#[derive(Debug, Default, Clone)]
pub struct Inventory {
    pub files: Vec<RemoteFile>,
}

impl Inventory {
    pub fn of(&self, kind: Kind) -> impl Iterator<Item = &RemoteFile> {
        self.files.iter().filter(move |f| f.kind == kind)
    }

    pub fn count(&self, kind: Kind) -> usize {
        self.of(kind).count()
    }

    pub fn bytes(&self, kind: Kind) -> u64 {
        self.of(kind).map(|f| f.size).sum()
    }
}

/// Find the photos, videos and music on a phone.
pub fn inventory(phone: &dyn Phone) -> io::Result<Inventory> {
    let roots: BTreeSet<&str> = Kind::ALL.iter().flat_map(|k| k.roots()).copied().collect();
    let roots: Vec<&str> = roots.into_iter().collect();
    let mut seen = BTreeSet::new();
    let mut files: Vec<RemoteFile> = phone
        .list(&roots)?
        .into_iter()
        .filter(|(rel, _)| worth_copying(rel) && seen.insert(rel.clone()))
        .filter_map(|(rel, size)| {
            Some(RemoteFile {
                kind: Kind::of(&rel)?,
                rel,
                size,
            })
        })
        .collect();
    files.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(Inventory { files })
}

/// Where a transfer is, for the progress display.
#[derive(Debug, Clone, Default)]
pub struct Progress {
    pub files_done: usize,
    pub files_total: usize,
    pub bytes_done: u64,
    pub bytes_total: u64,
    /// The file being copied, e.g. `DCIM/Camera/IMG_0001.jpg`.
    pub current: String,
}

/// What happened to one file that didn't simply arrive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Note {
    /// The same name held a different file; this one went next to it.
    Renamed {
        from: String,
        to: String,
    },
    Failed {
        rel: String,
        reason: String,
    },
}

#[derive(Debug, Clone, Default)]
pub struct Report {
    /// Copied and checked.
    pub copied: BTreeMap<Kind, usize>,
    /// Already on the new phone, identical.
    pub already_there: BTreeMap<Kind, usize>,
    pub failed: BTreeMap<Kind, usize>,
    pub bytes_copied: u64,
    pub notes: Vec<Note>,
    /// Stopped before the end.
    pub stopped: bool,
}

impl Report {
    pub fn total(map: &BTreeMap<Kind, usize>) -> usize {
        map.values().sum()
    }

    /// Every file is on the new phone and checked.
    pub fn complete(&self) -> bool {
        !self.stopped && Report::total(&self.failed) == 0
    }
}

/// Copy `files` from one phone to the other, checking each, through
/// `staging`. `stop` is looked at between files.
pub fn transfer(
    from: &dyn Phone,
    to: &dyn Phone,
    files: &[RemoteFile],
    staging: &Path,
    stop: &AtomicBool,
    mut progress: impl FnMut(&Progress),
) -> Report {
    let mut report = Report::default();
    let mut p = Progress {
        files_total: files.len(),
        bytes_total: files.iter().map(|f| f.size).sum(),
        ..Progress::default()
    };

    // What the new phone already has where these files would go.
    let roots: BTreeSet<&str> = files
        .iter()
        .filter_map(|f| f.rel.split('/').next())
        .collect();
    let roots: Vec<&str> = roots.into_iter().collect();
    let mut existing: BTreeMap<String, u64> =
        to.list(&roots).unwrap_or_default().into_iter().collect();
    let mut made_dirs = BTreeSet::new();
    let mut arrived = Vec::new();

    if let Err(e) = fs::create_dir_all(staging) {
        report.notes.push(Note::Failed {
            rel: String::new(),
            reason: format!("The stick can't be written to: {e}"),
        });
        report.failed.insert(Kind::Photos, files.len());
        return report;
    }

    for file in files {
        if stop.load(Ordering::SeqCst) {
            report.stopped = true;
            break;
        }
        p.current = file.rel.clone();
        progress(&p);

        match copy_one(from, to, file, staging, &mut existing, &mut made_dirs) {
            Ok(Copied::Arrived(rel, renamed)) => {
                *report.copied.entry(file.kind).or_default() += 1;
                report.bytes_copied += file.size;
                if renamed {
                    report.notes.push(Note::Renamed {
                        from: file.rel.clone(),
                        to: rel.clone(),
                    });
                }
                arrived.push(rel);
            }
            Ok(Copied::AlreadyThere) => *report.already_there.entry(file.kind).or_default() += 1,
            Err(e) => {
                *report.failed.entry(file.kind).or_default() += 1;
                report.notes.push(Note::Failed {
                    rel: file.rel.clone(),
                    reason: e.to_string(),
                });
            }
        }
        p.files_done += 1;
        p.bytes_done += file.size;
        progress(&p);
    }
    p.current.clear();
    progress(&p);

    if !arrived.is_empty() {
        to.announce(&arrived);
    }
    // Whatever is left, after a failure, goes too.
    let _ = fs::remove_dir_all(staging);
    report
}

enum Copied {
    /// At this path; true if it had to be renamed.
    Arrived(String, bool),
    AlreadyThere,
}

fn copy_one(
    from: &dyn Phone,
    to: &dyn Phone,
    file: &RemoteFile,
    staging: &Path,
    existing: &mut BTreeMap<String, u64>,
    made_dirs: &mut BTreeSet<String>,
) -> io::Result<Copied> {
    let local = staging.join("file");
    let _ = fs::remove_file(&local);
    from.pull(&file.rel, &local)?;
    let result = (|| {
        let local_hash = sha256_file(&local)?;
        if from.sha256(&file.rel)? != local_hash {
            return Err(io::Error::other(
                "changed while it was copied off the old phone",
            ));
        }

        // Never overwrite: an identical file is done, a different one stays
        // and this one gets a free name next to it.
        let mut target = file.rel.clone();
        let mut renamed = false;
        let mut n = 0;
        while let Some(&size) = existing.get(&target) {
            if size == file.size && to.sha256(&target)? == local_hash {
                return Ok(Copied::AlreadyThere);
            }
            n += 1;
            target = numbered(&file.rel, n);
            renamed = true;
        }

        if let Some((dir, _)) = target.rsplit_once('/') {
            if made_dirs.insert(dir.to_string()) {
                to.mkdirs(dir)?;
            }
        }
        to.push(&local, &target)?;
        existing.insert(target.clone(), file.size);
        if to.sha256(&target)? != local_hash {
            return Err(io::Error::other(
                "arrived on the new phone different; copy it again",
            ));
        }
        Ok(Copied::Arrived(target, renamed))
    })();
    // The customer's file doesn't stay on the stick.
    let _ = fs::remove_file(&local);
    result
}

/// `DCIM/a.jpg` as `DCIM/a (1).jpg`.
fn numbered(rel: &str, n: usize) -> String {
    let (dir, name) = rel.rsplit_once('/').map_or(("", rel), |(d, f)| (d, f));
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{e}")),
        _ => (name, String::new()),
    };
    let renamed = format!("{stem} ({n}){ext}");
    if dir.is_empty() {
        renamed
    } else {
        format!("{dir}/{renamed}")
    }
}

pub fn sha256_file(path: &Path) -> io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0; 1 << 16];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// A connected phone, for choosing.
#[derive(Debug, Clone)]
pub struct PhoneInfo {
    pub serial: String,
    pub state: DeviceState,
    /// "Samsung SM-A525F", once the phone allows this PC.
    pub title: String,
    pub android: String,
}

/// The phones adb sees, named.
pub fn phones(adb: &Adb) -> io::Result<Vec<PhoneInfo>> {
    Ok(adb
        .devices()?
        .into_iter()
        .map(|d| {
            let ready = d.state == DeviceState::Ready;
            let prop = |name| {
                if ready {
                    adb.getprop(&d.serial, name)
                } else {
                    String::new()
                }
            };
            let maker = prop("ro.product.manufacturer");
            let model = prop("ro.product.model");
            let model = if model.is_empty() {
                d.model_hint
                    .clone()
                    .unwrap_or_else(|| "Android phone".into())
            } else {
                model
            };
            PhoneInfo {
                title: phone_title(&maker, &model),
                android: prop("ro.build.version.release"),
                serial: d.serial,
                state: d.state,
            }
        })
        .collect())
}

/// "samsung", "SM-A525F" as "Samsung SM-A525F"; "Google", "Pixel 8" as
/// "Google Pixel 8"; a model that already names its maker stays as it is.
pub fn phone_title(maker: &str, model: &str) -> String {
    let (maker, model) = (maker.trim(), model.trim());
    let title = if maker.is_empty() || model.to_lowercase().starts_with(&maker.to_lowercase()) {
        model.to_string()
    } else {
        format!("{maker} {model}")
    };
    let mut chars = title.chars();
    chars
        .next()
        .map(|c| c.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}

/// The serial number with its middle hidden, for the screen.
pub fn masked_serial(serial: &str) -> String {
    let chars: Vec<char> = serial.chars().collect();
    if chars.len() <= 6 {
        return "*".repeat(chars.len());
    }
    let head: String = chars[..3].iter().collect();
    let tail: String = chars[chars.len() - 2..].iter().collect();
    format!("{head}****{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, path::PathBuf};

    /// A phone whose shared storage is a folder.
    struct FolderPhone {
        root: PathBuf,
        /// Files whose copy on this phone comes out different when pushed.
        corrupt_on_push: RefCell<BTreeSet<String>>,
        announced: RefCell<Vec<String>>,
    }

    impl FolderPhone {
        fn new(root: &Path) -> Self {
            Self {
                root: root.to_path_buf(),
                corrupt_on_push: RefCell::default(),
                announced: RefCell::default(),
            }
        }
        fn put(&self, rel: &str, data: &[u8]) {
            let path = self.root.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, data).unwrap();
        }
        fn read(&self, rel: &str) -> Vec<u8> {
            fs::read(self.root.join(rel)).unwrap()
        }
    }

    impl Phone for FolderPhone {
        fn list(&self, roots: &[&str]) -> io::Result<Vec<(String, u64)>> {
            fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, u64)>) {
                for e in fs::read_dir(dir).into_iter().flatten().flatten() {
                    let p = e.path();
                    if p.is_dir() {
                        walk(&p, base, out);
                    } else {
                        let rel = p
                            .strip_prefix(base)
                            .unwrap()
                            .to_string_lossy()
                            .replace('\\', "/");
                        out.push((rel, e.metadata().unwrap().len()));
                    }
                }
            }
            let mut out = Vec::new();
            for r in roots {
                walk(&self.root.join(r), &self.root, &mut out);
            }
            Ok(out)
        }
        fn sha256(&self, rel: &str) -> io::Result<String> {
            sha256_file(&self.root.join(rel))
        }
        fn pull(&self, rel: &str, local: &Path) -> io::Result<()> {
            fs::copy(self.root.join(rel), local).map(drop)
        }
        fn push(&self, local: &Path, rel: &str) -> io::Result<()> {
            fs::copy(local, self.root.join(rel))?;
            if self.corrupt_on_push.borrow().contains(rel) {
                fs::write(self.root.join(rel), b"garbled")?;
            }
            Ok(())
        }
        fn mkdirs(&self, rel_dir: &str) -> io::Result<()> {
            fs::create_dir_all(self.root.join(rel_dir))
        }
        fn free_bytes(&self) -> Option<u64> {
            None
        }
        fn announce(&self, rels: &[String]) {
            self.announced.borrow_mut().extend(rels.iter().cloned());
        }
    }

    fn phones() -> (tempfile::TempDir, FolderPhone, FolderPhone, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let old = FolderPhone::new(&dir.path().join("old"));
        let new = FolderPhone::new(&dir.path().join("new"));
        fs::create_dir_all(&new.root).unwrap();
        let staging = dir.path().join("stick/staging");
        (dir, old, new, staging)
    }

    #[test]
    fn media_is_found_by_kind_and_junk_is_left_out() {
        let (_d, old, _, _) = phones();
        old.put("DCIM/Camera/IMG_1.jpg", b"photo");
        old.put("DCIM/Camera/VID_1.mp4", b"video");
        old.put("DCIM/Camera/.trashed-1700000000-IMG_0.jpg", b"deleted");
        old.put("DCIM/.thumbnails/1.jpg", b"thumb");
        old.put("Music/song.mp3", b"song");
        old.put("Download/notes.pdf", b"not media");
        let inv = inventory(&old).unwrap();
        assert_eq!(inv.count(Kind::Photos), 1);
        assert_eq!(inv.count(Kind::Videos), 1);
        assert_eq!(inv.count(Kind::Music), 1);
        assert_eq!(inv.bytes(Kind::Videos), 5);
    }

    #[test]
    fn files_arrive_in_the_same_folders_checked_and_the_stick_is_left_empty() {
        let (_d, old, new, staging) = phones();
        old.put("DCIM/Camera/IMG_1.jpg", b"photo one");
        old.put("Pictures/Screenshots/shot.png", b"screenshot");
        let inv = inventory(&old).unwrap();
        let mut seen = 0;
        let report = transfer(
            &old,
            &new,
            &inv.files,
            &staging,
            &AtomicBool::new(false),
            |_| seen += 1,
        );
        assert!(report.complete());
        assert_eq!(report.copied[&Kind::Photos], 2);
        assert_eq!(new.read("DCIM/Camera/IMG_1.jpg"), b"photo one");
        assert_eq!(new.read("Pictures/Screenshots/shot.png"), b"screenshot");
        assert_eq!(new.announced.borrow().len(), 2);
        assert!(!staging.exists(), "staging should be gone");
        assert!(seen >= 3);
    }

    #[test]
    fn nothing_is_overwritten_and_a_second_run_finds_everything_there() {
        let (_d, old, new, staging) = phones();
        old.put("DCIM/Camera/IMG_1.jpg", b"from the old phone");
        old.put("DCIM/Camera/IMG_2.jpg", b"same on both");
        new.put("DCIM/Camera/IMG_1.jpg", b"the new phone's own photo");
        new.put("DCIM/Camera/IMG_2.jpg", b"same on both");
        let inv = inventory(&old).unwrap();
        let report = transfer(
            &old,
            &new,
            &inv.files,
            &staging,
            &AtomicBool::new(false),
            |_| {},
        );
        assert!(report.complete());
        assert_eq!(
            new.read("DCIM/Camera/IMG_1.jpg"),
            b"the new phone's own photo"
        );
        assert_eq!(new.read("DCIM/Camera/IMG_1 (1).jpg"), b"from the old phone");
        assert_eq!(report.already_there[&Kind::Photos], 1);
        assert!(report.notes.contains(&Note::Renamed {
            from: "DCIM/Camera/IMG_1.jpg".into(),
            to: "DCIM/Camera/IMG_1 (1).jpg".into(),
        }));

        let again = transfer(
            &old,
            &new,
            &inv.files,
            &staging,
            &AtomicBool::new(false),
            |_| {},
        );
        assert_eq!(Report::total(&again.copied), 0);
        assert_eq!(again.already_there[&Kind::Photos], 2);
    }

    #[test]
    fn a_file_that_arrives_different_is_reported_not_counted() {
        let (_d, old, new, staging) = phones();
        old.put("DCIM/a.jpg", b"good");
        old.put("DCIM/b.jpg", b"good too");
        new.corrupt_on_push.borrow_mut().insert("DCIM/a.jpg".into());
        let inv = inventory(&old).unwrap();
        let report = transfer(
            &old,
            &new,
            &inv.files,
            &staging,
            &AtomicBool::new(false),
            |_| {},
        );
        assert!(!report.complete());
        assert_eq!(report.copied[&Kind::Photos], 1);
        assert_eq!(report.failed[&Kind::Photos], 1);
        assert!(matches!(&report.notes[0], Note::Failed { rel, .. } if rel == "DCIM/a.jpg"));
    }

    #[test]
    fn stopping_ends_between_files() {
        let (_d, old, new, staging) = phones();
        old.put("DCIM/a.jpg", b"1");
        old.put("DCIM/b.jpg", b"2");
        let inv = inventory(&old).unwrap();
        let stop = AtomicBool::new(false);
        let report = transfer(&old, &new, &inv.files, &staging, &stop, |p| {
            if p.files_done == 1 {
                stop.store(true, Ordering::SeqCst);
            }
        });
        assert!(report.stopped);
        assert_eq!(Report::total(&report.copied), 1);
    }

    #[test]
    fn phone_output_is_parsed() {
        let listing = "12 /sdcard/DCIM/Camera/IMG 1.jpg\n7 /sdcard/Music/a.mp3\n";
        assert_eq!(
            parse_listing(listing),
            vec![
                ("DCIM/Camera/IMG 1.jpg".to_string(), 12),
                ("Music/a.mp3".to_string(), 7)
            ]
        );
        let digest = "ab".repeat(32);
        assert_eq!(parse_digest(&format!("{digest}  /sdcard/x")), Some(digest));
        let df = "Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/fuse 100 40 60 40% /storage/emulated\n";
        assert_eq!(parse_df_free(df), Some(60 * 1024));
    }

    #[test]
    fn names_titles_and_serials() {
        assert_eq!(
            numbered("DCIM/Camera/IMG_1.jpg", 2),
            "DCIM/Camera/IMG_1 (2).jpg"
        );
        assert_eq!(numbered("README", 1), "README (1)");
        assert_eq!(phone_title("samsung", "SM-A525F"), "Samsung SM-A525F");
        assert_eq!(phone_title("Google", "Google Pixel 8"), "Google Pixel 8");
        assert_eq!(masked_serial("R58N91ABCDE"), "R58****DE");
    }
}
