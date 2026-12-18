//! adb for cleanroom. Finding adb, where its key lives and stopping its
//! server are Bench's shared `bench-adb` crate's job; this adds the commands
//! cleanroom runs.

use std::process::{Child, Command, Stdio};

use crate::{models::settings::AdbStrategy, services::settings::load_settings};

#[derive(Debug, Clone)]
pub struct AdbRunner {
    adb_path: String,
}

impl AdbRunner {
    pub fn detect() -> Option<Self> {
        let settings = load_settings();

        match settings.adb_strategy {
            AdbStrategy::Bundled => Self::detect_bundled().or_else(Self::detect_system),
            AdbStrategy::System => Self::detect_system().or_else(Self::detect_bundled),
        }
    }

    pub fn adb_path(&self) -> &str {
        &self.adb_path
    }

    pub fn devices_long(&self) -> std::io::Result<String> {
        self.run(&["devices", "-l"])
    }

    pub fn get_prop(&self, serial: &str, prop: &str) -> std::io::Result<String> {
        self.run(&["-s", serial, "shell", "getprop", prop])
    }

    pub fn list_user_packages(&self, serial: &str) -> std::io::Result<String> {
        self.run(&["-s", serial, "shell", "pm", "list", "packages", "-3"])
    }

    pub fn list_packages(&self, serial: &str) -> std::io::Result<String> {
        self.run(&["-s", serial, "shell", "pm", "list", "packages"])
    }

    pub fn package_paths(&self, serial: &str, package_name: &str) -> std::io::Result<String> {
        self.run(&["-s", serial, "shell", "pm", "path", package_name])
    }

    pub fn resolve_home_package(&self, serial: &str) -> std::io::Result<String> {
        self.run(&[
            "-s",
            serial,
            "shell",
            "cmd",
            "package",
            "resolve-activity",
            "--brief",
            "android.intent.action.MAIN",
            "android.intent.category.HOME",
        ])
    }

    pub fn dump_package(&self, serial: &str, package_name: &str) -> std::io::Result<String> {
        self.run(&["-s", serial, "shell", "pm", "dump", package_name])
    }

    pub fn dump_notifications(&self, serial: &str) -> std::io::Result<String> {
        self.run(&["-s", serial, "shell", "dumpsys", "notification"])
    }

    pub fn pull_file(
        &self,
        serial: &str,
        remote_path: &str,
        local_path: &std::path::Path,
    ) -> std::io::Result<String> {
        let local_path = local_path.to_string_lossy().to_string();
        self.run(&["-s", serial, "pull", remote_path, &local_path])
    }

    pub fn uninstall_package(&self, serial: &str, package_name: &str) -> std::io::Result<String> {
        let mut command = adb_command(&self.adb_path);
        let output = command
            .args(["-s", serial, "uninstall", package_name])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

        if !output.status.success() {
            return Err(std::io::Error::other(if stderr.is_empty() {
                stdout
            } else {
                stderr
            }));
        }

        if stdout.contains("Success") {
            Ok(stdout)
        } else {
            Err(std::io::Error::other(if stdout.is_empty() {
                "ADB uninstall did not report success".to_string()
            } else {
                stdout
            }))
        }
    }

    pub fn start_activity(&self, serial: &str, action: &str) -> std::io::Result<String> {
        self.run(&["-s", serial, "shell", "am", "start", "-a", action])
    }

    pub fn spawn_track_devices(&self) -> std::io::Result<Child> {
        adb_command(&self.adb_path)
            .args(["track-devices"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
    }

    fn run(&self, args: &[&str]) -> std::io::Result<String> {
        let mut command = adb_command(&self.adb_path);
        let output = command
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

        if output.status.success() {
            Ok(stdout)
        } else {
            Err(std::io::Error::other(if stderr.is_empty() {
                stdout
            } else {
                stderr
            }))
        }
    }

    fn detect_bundled() -> Option<Self> {
        bench_adb::locate_bundled().map(Self::from)
    }

    fn detect_system() -> Option<Self> {
        bench_adb::locate_system().map(Self::from)
    }
}

impl From<bench_adb::Adb> for AdbRunner {
    fn from(adb: bench_adb::Adb) -> Self {
        Self {
            adb_path: adb.path().to_string_lossy().to_string(),
        }
    }
}

fn adb_command(program: &str) -> Command {
    bench_adb::command(program)
}
