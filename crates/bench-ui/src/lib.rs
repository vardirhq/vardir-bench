//! Vardir Bench's shared Slint theme and components.
//!
//! Every Bench tool imports its UI from here, so there is one implementation of
//! each component to keep right. Use it from a tool's `build.rs`:
//!
//! ```ignore
//! slint_build::compile_with_config(
//!     "ui/app.slint",
//!     slint_build::CompilerConfiguration::new()
//!         .with_library_paths(bench_ui::library_paths()),
//! )
//! ```
//!
//! and in `.slint` files: `import { Theme, Button } from "@bench-ui";`

use std::{collections::HashMap, path::PathBuf};

/// The `@bench-ui` library path for `slint_build::CompilerConfiguration::with_library_paths`.
pub fn library_paths() -> HashMap<String, PathBuf> {
    let lib = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("ui/lib.slint");
    HashMap::from([("bench-ui".to_string(), lib)])
}

/// The directory holding the `.slint` sources, so a build script can watch it.
pub fn ui_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("ui")
}
