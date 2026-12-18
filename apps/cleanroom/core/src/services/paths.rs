//! Where Cleanroom keeps its files: settings, reports and the package cache.
//!
//! By default these are the platform's per-user folders, as the desktop app
//! has always used. A host that must leave nothing on the PC, such as Vardir
//! Bench running from a USB stick, calls [`set_data_root`] once at start-up
//! and everything goes under that folder instead.

use std::{path::PathBuf, sync::OnceLock};

static DATA_ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Keep every file Cleanroom writes under `root`. Only the first call counts.
pub fn set_data_root(root: PathBuf) {
    let _ = DATA_ROOT.set(root);
}

/// Settings and the default reports folder.
pub fn data_root() -> PathBuf {
    if let Some(root) = DATA_ROOT.get() {
        return root.clone();
    }
    if let Some(path) = std::env::var_os("XDG_DATA_HOME") {
        return PathBuf::from(path).join("cleanroom");
    }
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("cleanroom");
    }
    std::env::temp_dir().join("cleanroom")
}

/// Package labels and icons, which can be rebuilt at any time. APKs are
/// copied here only while their name and icon are read.
pub fn cache_root() -> PathBuf {
    if let Some(root) = DATA_ROOT.get() {
        return root.join("cache");
    }
    if let Some(path) = std::env::var_os("XDG_CACHE_HOME") {
        return PathBuf::from(path).join("cleanroom");
    }
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home).join(".cache").join("cleanroom");
    }
    std::env::temp_dir().join("cleanroom")
}
