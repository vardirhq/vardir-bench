//! Cleanroom's engine, free of any UI toolkit: finding ADB and the phones on
//! it, scanning installed packages against the detection rules, removing the
//! ones a technician picks, and writing reports.
//!
//! Vardir Bench calls `backend`.
//! Where files go is set once with [`services::paths::set_data_root`]; without
//! it, the platform's per-user folders are used as before.

pub mod backend;
pub mod models;
pub mod services;
