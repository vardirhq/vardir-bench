//! Bench's one way to talk to Android phones: Google's adb, run from the
//! stick.
//!
//! - adb is looked for in `platform-tools/<os>/` next to Bench, then on the
//!   PC's PATH.
//! - adb's key, which phones remember as "this computer", is kept on the
//!   stick: see [`set_home`].
//! - If Bench starts adb's server, [`stop_server_if_started`] stops it again,
//!   so nothing keeps running once Bench is closed. A server that was already
//!   running belongs to someone else and is left alone.
//!
//! Every tool that uses adb goes through [`command`], so these hold for all
//! of them.

use std::{
    io,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, Once, OnceLock,
    },
    time::Duration,
};

static PLATFORM_TOOLS: OnceLock<PathBuf> = OnceLock::new();
static HOME: OnceLock<PathBuf> = OnceLock::new();
static FIRST_USE: Once = Once::new();
static STARTED_SERVER: AtomicBool = AtomicBool::new(false);
static LOCATED: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The port adb's server listens on, unless `ANDROID_ADB_SERVER_PORT` says otherwise.
const DEFAULT_SERVER_PORT: u16 = 5037;

/// Look for adb in `dir/<os>/adb` first, e.g. `E:\platform-tools`.
pub fn set_platform_tools(dir: PathBuf) {
    let _ = PLATFORM_TOOLS.set(dir);
}

/// Keep adb's key (`.android/adbkey`) in `dir/.android` instead of the PC
/// user's home folder. adb has no setting of its own for this, so it is given
/// `dir` as its home folder. Tried on Linux; on Windows `USERPROFILE` is set
/// as well, not yet tried there. Only a server started after this call is
/// affected.
pub fn set_home(dir: PathBuf) {
    let _ = HOME.set(dir);
}

/// Whether an adb server is listening on this PC, ours or anyone's.
pub fn server_running() -> bool {
    let port = std::env::var("ANDROID_ADB_SERVER_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(DEFAULT_SERVER_PORT);
    let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    std::net::TcpStream::connect_timeout(&address, Duration::from_millis(300)).is_ok()
}

/// Stop adb's server if Bench started it. Call once, when Bench closes.
pub fn stop_server_if_started() {
    if STARTED_SERVER.load(Ordering::SeqCst) {
        if let Some(adb) = locate() {
            let _ = adb.run(&["kill-server"]);
        }
    }
}

/// A command for the adb at `program`, set up as Bench needs: adb's home on
/// the stick and, on Windows, no console window.
pub fn command(program: impl AsRef<Path>) -> Command {
    // The first adb command starts a server if none is running; remember
    // that it was ours.
    FIRST_USE.call_once(|| {
        if !server_running() {
            STARTED_SERVER.store(true, Ordering::SeqCst);
        }
    });
    let mut command = Command::new(program.as_ref());
    if let Some(home) = HOME.get() {
        command.env("HOME", home);
        #[cfg(target_os = "windows")]
        command.env("USERPROFILE", home);
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// adb from the stick, else from the PC. Found once, then remembered.
pub fn locate() -> Option<Adb> {
    let mut located = LOCATED.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(path) = located.as_ref() {
        return Some(Adb { path: path.clone() });
    }
    let adb = locate_bundled().or_else(locate_system)?;
    *located = Some(adb.path.clone());
    Some(adb)
}

/// adb from the stick, or from the repository in development.
pub fn locate_bundled() -> Option<Adb> {
    bundled_candidates()
        .into_iter()
        .find(|path| works(path))
        .map(|path| Adb { path })
}

/// adb on the PC's PATH.
pub fn locate_system() -> Option<Adb> {
    let path = PathBuf::from("adb");
    works(&path).then_some(Adb { path })
}

fn bundled_candidates() -> Vec<PathBuf> {
    let in_tools = |dir: PathBuf| dir.join(os_dir()).join(binary_name());
    let mut candidates = Vec::new();
    if let Some(dir) = PLATFORM_TOOLS.get() {
        candidates.push(in_tools(dir.clone()));
    }
    // For trying things out, e.g. a pretend phone.
    if let Some(dir) = std::env::var_os("BENCH_PLATFORM_TOOLS") {
        candidates.push(in_tools(PathBuf::from(dir)));
    }
    if let Some(dir) = std::env::var_os("CLEANROOM_RESOURCE_DIR") {
        candidates.push(in_tools(PathBuf::from(dir).join("platform-tools")));
    }
    if let Some(dir) = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf))
    {
        candidates.push(in_tools(dir.join("platform-tools")));
    }
    // In development: the copy in the repository.
    candidates.push(in_tools(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/cleanroom/platform-tools"),
    ));
    let mut unique: Vec<PathBuf> = Vec::new();
    for c in candidates {
        if !unique.contains(&c) {
            unique.push(c);
        }
    }
    unique
}

fn works(path: &Path) -> bool {
    if path.components().count() > 1 && !path.exists() {
        return false;
    }
    #[cfg(unix)]
    if path.exists() {
        use std::os::unix::fs::PermissionsExt;
        // Copied onto a FAT stick, adb can lose its execute bit.
        if let Ok(meta) = std::fs::metadata(path) {
            let mut perms = meta.permissions();
            if perms.mode() & 0o111 == 0 {
                perms.set_mode(perms.mode() | 0o755);
                let _ = std::fs::set_permissions(path, perms);
            }
        }
    }
    // `version` doesn't start a server.
    Command::new(path)
        .arg("version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

fn os_dir() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn binary_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "adb.exe"
    } else {
        "adb"
    }
}

/// A phone as `adb devices -l` lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    pub serial: String,
    pub state: DeviceState,
    /// From `model:`, with underscores as spaces. Ask the phone for the real one.
    pub model_hint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeviceState {
    /// Allowed and ready.
    Ready,
    /// Waiting for the "Allow USB debugging?" question on the phone.
    Unauthorized,
    /// Visible but not answering.
    Offline,
    Other(String),
}

/// The output of `adb devices -l`, parsed.
pub fn parse_devices(output: &str) -> Vec<Device> {
    output
        .lines()
        .skip_while(|line| !line.starts_with("List of devices attached"))
        .skip(1)
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let serial = parts.next()?.to_string();
            let state = match parts.next()? {
                "device" => DeviceState::Ready,
                "unauthorized" => DeviceState::Unauthorized,
                "offline" => DeviceState::Offline,
                other => DeviceState::Other(other.to_string()),
            };
            let model_hint =
                parts.find_map(|p| p.strip_prefix("model:").map(|m| m.replace('_', " ")));
            Some(Device {
                serial,
                state,
                model_hint,
            })
        })
        .collect()
}

/// Quote `arg` for the phone's shell, which `adb shell` hands its arguments
/// to as one line: `it's` becomes `'it'\''s'`.
pub fn shell_quote(arg: &str) -> String {
    format!("'{}'", arg.replace('\'', r"'\''"))
}

/// A located adb.
#[derive(Debug, Clone)]
pub struct Adb {
    path: PathBuf,
}

impl Adb {
    /// The adb at `path`, as given.
    pub fn at(path: PathBuf) -> Adb {
        Adb { path }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Run adb with `args`; its output, trimmed, or what it said on failure.
    pub fn run(&self, args: &[&str]) -> io::Result<String> {
        let output = command(&self.path)
            .args(args)
            .stdin(Stdio::null())
            .output()?;
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if output.status.success() {
            Ok(stdout)
        } else {
            Err(io::Error::other(if stderr.is_empty() {
                stdout
            } else {
                stderr
            }))
        }
    }

    pub fn devices(&self) -> io::Result<Vec<Device>> {
        self.run(&["devices", "-l"]).map(|out| parse_devices(&out))
    }

    /// Run a command on the phone. Each argument is quoted, so paths with
    /// spaces and quotes arrive as they are.
    pub fn shell(&self, serial: &str, args: &[&str]) -> io::Result<String> {
        let line = args
            .iter()
            .map(|a| shell_quote(a))
            .collect::<Vec<_>>()
            .join(" ");
        self.run(&["-s", serial, "shell", &line])
    }

    pub fn getprop(&self, serial: &str, name: &str) -> String {
        self.shell(serial, &["getprop", name]).unwrap_or_default()
    }

    /// Copy a file off the phone, keeping its modified time.
    pub fn pull(&self, serial: &str, remote: &str, local: &Path) -> io::Result<()> {
        let local = local.to_string_lossy();
        self.run(&["-s", serial, "pull", "-a", remote, &local])
            .map(drop)
    }

    /// Copy a file onto the phone. adb keeps its modified time.
    pub fn push(&self, serial: &str, local: &Path, remote: &str) -> io::Result<()> {
        let local = local.to_string_lossy();
        self.run(&["-s", serial, "push", &local, remote]).map(drop)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn devices_are_parsed_with_their_state_and_model() {
        let out = "List of devices attached\n\
                   R58N91ABCDE   device usb:1-1 product:a52q model:SM_A525F device:a52q\n\
                   1A2B3C        unauthorized usb:1-2 transport_id:2\n\n";
        let devices = parse_devices(out);
        assert_eq!(devices.len(), 2);
        assert_eq!(devices[0].state, DeviceState::Ready);
        assert_eq!(devices[0].model_hint.as_deref(), Some("SM A525F"));
        assert_eq!(devices[1].state, DeviceState::Unauthorized);
        assert!(parse_devices("List of devices attached\n").is_empty());
    }

    #[test]
    fn shell_arguments_survive_spaces_and_quotes() {
        assert_eq!(
            shell_quote("/sdcard/DCIM/My trip"),
            "'/sdcard/DCIM/My trip'"
        );
        assert_eq!(shell_quote("it's"), r"'it'\''s'");
    }
}
