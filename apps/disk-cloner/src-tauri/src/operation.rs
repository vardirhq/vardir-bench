use crate::models::{CloneConfig, DiskDevice};
use Operation::*;
use serde::Deserialize;
use std::{
    fs::{DirBuilder, File, OpenOptions},
    io,
    os::unix::fs::{DirBuilderExt, FileTypeExt, OpenOptionsExt},
    path::Path,
    process::Command,
};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Operation {
    Clone,
    Flash,
    Create,
    Restore,
    Wipe,
    Health,
    Read,
    Benchmark,
    Recover,
    Signatures,
}

#[derive(Deserialize)]
pub struct Request {
    pub operation: Operation,
    pub disk: DiskDevice,
    pub target: Option<DiskDevice>,
    pub image: String,
    pub confirmation: String,
    pub verify: bool,
}

pub struct Plan {
    pub config: CloneConfig,
    pub operation: Operation,
    pub program: &'static str,
    pub input: Option<File>,
    sequences: Vec<(String, String)>,
}

fn validate_disk(selected: &DiskDevice, devices: &[DiskDevice], write: bool) -> Result<(), String> {
    let disk = crate::find_device(devices, &selected.path)?;
    if disk != selected || disk.size_bytes == 0 {
        return Err(format!(
            "{} changed or has unknown capacity. Refresh and reselect.",
            disk.path
        ));
    }
    if let Some(usage) = disk.mounted_partitions.first() {
        return Err(format!(
            "{} is in use ({}). System and mounted drives are protected.",
            disk.path,
            usage.mountpoint.as_deref().unwrap_or(&usage.path)
        ));
    }
    if write && disk.read_only {
        return Err(format!("{} is read-only.", disk.path));
    }
    Ok(())
}

impl Request {
    pub fn plan(&self, devices: &[DiskDevice], fake: bool) -> Result<Plan, String> {
        let op = self.operation;
        let disk = &self.disk;
        let writes_disk = matches!(op, Flash | Restore | Wipe | Signatures);
        validate_disk(disk, devices, writes_disk)?;
        let destination = if op == Clone {
            let target = self.target.as_ref().ok_or("Choose a target drive.")?;
            validate_disk(target, devices, true)?;
            if target.path == disk.path {
                return Err("Choose two different drives.".into());
            }
            Some(target)
        } else if writes_disk {
            Some(disk)
        } else {
            None
        };
        if let Some(target) = destination {
            if self.confirmation != target.path {
                return Err("Type the exact destination device path to confirm.".into());
            }
        }
        let mut size = disk.size_bytes;
        let mut input = None;
        let mut source = disk.path.clone();
        let mut target = destination.map(|d| d.path.clone()).unwrap_or_default();
        if matches!(op, Flash | Restore | Create | Recover) {
            let path = Path::new(&self.image);
            if !path.is_absolute()
                || path.file_name().is_none()
                || self.image.chars().any(char::is_control)
            {
                return Err("Enter an absolute image or recovery path.".into());
            }
            let extension = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            let valid = match op {
                Flash => matches!(extension.as_str(), "img" | "iso"),
                Recover => true,
                _ => matches!(extension.as_str(), "raw" | "img" | "dd"),
            };
            if !valid {
                return Err("Choose a supported uncompressed image format.".into());
            }
            if matches!(op, Flash | Restore) {
                source = self.image.clone();
                if fake {
                    size = 1024 * 1024 * 1024;
                } else {
                    let file = OpenOptions::new()
                        .read(true)
                        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                        .open(path)
                        .map_err(|e| format!("Cannot open image: {e}"))?;
                    let meta = file.metadata().map_err(|e| e.to_string())?;
                    if !meta.is_file() || meta.len() == 0 {
                        return Err("Select a nonempty regular image file.".into());
                    }
                    size = meta.len();
                    input = Some(file);
                }
            } else {
                target = self.image.clone();
            }
        }
        if destination.is_some_and(|d| d.size_bytes < size) {
            return Err("Destination is too small.".into());
        }
        let (program, description) = match op {
            Wipe => match disk.rotational {
                Some(true) => {
                    source = "/dev/zero".into();
                    ("dd", "zero overwrite and compare")
                }
                Some(false) => ("blkdiscard", "--secure"),
                None => return Err("Cannot determine storage type. Wipe blocked.".into()),
            },
            Signatures => ("wipefs", "--all --lock=yes"),
            Health => ("smartctl", "-H -A"),
            Recover => ("ddrescue", "-n"),
            Benchmark => {
                size = size.min(1024 * 1024 * 1024);
                ("dd", "direct sequential read")
            }
            Read => ("dd", "full read"),
            _ => ("dd", "conv=fsync"),
        };
        let verify = (self.verify && matches!(op, Clone | Flash | Create | Restore))
            || (op == Wipe && program == "dd");
        let command_preview = format!("{program} {description}  {source}  {target}");
        Ok(Plan {
            sequences: std::iter::once(disk)
                .chain(destination)
                .filter_map(|d| Some((d.name.clone(), d.disk_sequence.clone()?)))
                .collect(),
            operation: op,
            program,
            input,
            config: CloneConfig {
                source_path: source,
                target_path: target,
                total_bytes: size,
                verify_after_clone: verify,
                command_preview,
            },
        })
    }
}

fn open_disk(path: &str, write: bool, exclusive: bool) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .write(write)
        .custom_flags(libc::O_NOFOLLOW | if exclusive { libc::O_EXCL } else { 0 })
        .open(path)?;
    if !file.metadata()?.file_type().is_block_device() {
        return Err(io::Error::other("Expected a block device"));
    }
    Ok(file)
}

pub struct Prepared {
    pub command: Command,
    pub output: io::PipeReader,
    pub compare: Option<(File, File)>,
    pub recovery_dir: Option<File>,
}

impl Plan {
    pub fn prepare(&mut self) -> io::Result<Prepared> {
        let c = &self.config;
        let mut command = Command::new(self.program);
        let (output, writer) = io::pipe()?;
        command.env("LC_ALL", "C").stderr(writer.try_clone()?);
        let mut compare = None;
        let mut recovery_dir = None;
        if self.program == "dd" {
            let source = match self.input.take() {
                Some(file) => file,
                None if self.operation == Wipe => File::open("/dev/zero")?,
                None => open_disk(&c.source_path, false, true)?,
            };
            let target = match self.operation {
                Create => OpenOptions::new()
                    .read(true)
                    .write(true)
                    .mode(0o600)
                    .create_new(true)
                    .open(&c.target_path)?,
                Read | Benchmark => File::options().write(true).open("/dev/null")?,
                _ => open_disk(&c.target_path, true, true)?,
            };
            if c.verify_after_clone {
                compare = Some((source.try_clone()?, target.try_clone()?));
            }
            command
                .stdin(source)
                .stdout(target)
                .args(["bs=4M", "status=progress"])
                .arg(format!("count={}B", c.total_bytes));
            if self.operation == Benchmark {
                command.arg("iflag=direct");
            }
            if !matches!(self.operation, Read | Benchmark) {
                command.arg("conv=fsync");
            }
        } else {
            // Keep the selected device pinned across exec. blkdiscard takes its own exclusive lock.
            let disk = open_disk(&c.source_path, false, self.program != "blkdiscard")?;
            command.stdin(disk).stdout(writer);
            match self.operation {
                Health => {
                    command.args(["-H", "-A", &c.source_path]);
                }
                Wipe => {
                    command.args(["--secure", "/proc/self/fd/0"]);
                }
                Signatures => {
                    command.args(["--all", "--lock=yes", "/proc/self/fd/0"]);
                }
                Recover => {
                    DirBuilder::new().mode(0o700).create(&c.target_path)?;
                    let dir = File::options()
                        .read(true)
                        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
                        .open(&c.target_path)?;
                    use std::os::fd::AsRawFd;
                    use std::os::unix::fs::MetadataExt;
                    let meta = dir.metadata()?;
                    if meta.uid() != 0
                        || meta.mode() & 0o077 != 0
                        || std::fs::read_dir(&c.target_path)?.next().is_some()
                    {
                        return Err(io::Error::other(
                            "Recovery requires a new private directory",
                        ));
                    }
                    command
                        .current_dir(format!("/proc/self/fd/{}", dir.as_raw_fd()))
                        .args(["-n", "/proc/self/fd/0", "disk.img", "disk.map"]);
                    recovery_dir = Some(dir);
                }
                _ => unreachable!(),
            }
        }
        for (name, expected) in &self.sequences {
            if crate::device::disk_sequence(name).as_ref() != Some(expected) {
                return Err(io::Error::other(
                    "Drive changed while opening. Refresh and reselect.",
                ));
            }
        }
        Ok(Prepared {
            command,
            output,
            compare,
            recovery_dir,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fake::fake_disks;

    #[test]
    fn dd_copies_exact_length_and_never_replaces_an_image() {
        use std::io::{Read, Seek};
        let dir = std::env::temp_dir().join(format!("mldc-dd-{}", std::process::id()));
        DirBuilder::new().mode(0o700).create(&dir).unwrap();
        let input = dir.join("source");
        let output = dir.join("target.img");
        std::fs::write(&input, b"payload-extra").unwrap();
        let mut req = request(Create);
        req.image = output.to_str().unwrap().into();
        let mut plan = req.plan(&fake_disks(), true).unwrap();
        plan.config.total_bytes = 7;
        plan.input = Some(File::open(&input).unwrap());
        let mut prepared = plan.prepare().unwrap();
        let mut child = prepared.command.spawn().unwrap();
        drop(prepared.command);
        let mut log = String::new();
        prepared.output.read_to_string(&mut log).unwrap();
        assert!(child.wait().unwrap().success(), "{log}");
        assert!(log.contains("7 bytes"));
        let (_, mut target) = prepared.compare.unwrap();
        target.rewind().unwrap();
        let mut data = Vec::new();
        target.read_to_end(&mut data).unwrap();
        assert_eq!(data, b"payload");
        plan.input = Some(File::open(&input).unwrap());
        assert!(matches!(plan.prepare(),Err(e) if e.kind()==io::ErrorKind::AlreadyExists));
        std::fs::remove_file(input).unwrap();
        std::fs::remove_file(output).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    fn request(operation: Operation) -> Request {
        let disks = fake_disks();
        Request {
            operation,
            disk: disks[3].clone(),
            target: Some(disks[1].clone()),
            image: "/demo.img".into(),
            confirmation: disks[if operation == Clone { 1 } else { 3 }].path.clone(),
            verify: true,
        }
    }

    #[test]
    fn rejects_missing_confirmation_and_changed_identity() {
        for op in [Clone, Flash, Restore, Wipe, Signatures] {
            let mut req = request(op);
            assert!(req.plan(&fake_disks(), true).is_ok());
            req.confirmation.clear();
            assert!(req.plan(&fake_disks(), true).is_err());
            let mut req = request(op);
            req.disk.serial = Some("replaced".into());
            assert!(req.plan(&fake_disks(), true).is_err());
        }
    }

    #[test]
    fn blocks_system_drives_and_unsafe_targets() {
        let disks = fake_disks();
        for op in [
            Clone, Create, Health, Read, Benchmark, Recover, Wipe, Signatures, Flash, Restore,
        ] {
            let mut req = request(op);
            req.disk = disks[0].clone();
            if op != Clone {
                req.confirmation = req.disk.path.clone();
            }
            assert!(req.plan(&disks, true).is_err());
        }
        let mut disks = disks;
        let mut req = request(Clone);
        for target in [0, 2, 3] {
            req.target = Some(disks[target].clone());
            req.confirmation = disks[target].path.clone();
            assert!(req.plan(&disks, true).is_err());
        }
        disks[1].read_only = true;
        let mut req = request(Clone);
        req.target = Some(disks[1].clone());
        assert!(req.plan(&disks, true).is_err());
        disks[1].read_only = false;
        disks[1].size_bytes = 1;
        req.target = Some(disks[1].clone());
        assert!(req.plan(&disks, true).is_err());
    }

    #[test]
    fn chooses_wipe_by_medium_and_fails_closed() {
        let mut disks = fake_disks();
        let mut req = request(Wipe);
        req.verify = false;
        assert_eq!(req.plan(&disks, true).unwrap().program, "blkdiscard");
        for kind in [Some(true), None] {
            disks[3].rotational = kind;
            req.disk = disks[3].clone();
            let planned = req.plan(&disks, true);
            if kind.is_none() {
                assert!(planned.is_err());
            } else {
                let plan = planned.unwrap();
                assert_eq!(plan.program, "dd");
                assert!(plan.config.verify_after_clone);
            }
        }
    }

    #[test]
    fn checks_image_paths_and_capacity_without_touching_drives() {
        let mut req = request(Flash);
        for bad in ["relative.iso", "/bad.zip", "/dev/null"] {
            req.image = bad.into();
            assert!(req.plan(&fake_disks(), true).is_err());
        }
        let dir = std::env::temp_dir().join(format!("mldc-test-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("source.iso");
        req.image = path.to_str().unwrap().into();
        let file = File::create_new(&path).unwrap();
        let mut disks = fake_disks();
        disks[3].size_bytes = 1024;
        req.disk = disks[3].clone();
        assert!(req.plan(&disks, false).is_err());
        file.set_len(1025).unwrap();
        assert!(req.plan(&disks, false).is_err());
        file.set_len(1024).unwrap();
        assert_eq!(req.plan(&disks, false).unwrap().config.total_bytes, 1024);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
