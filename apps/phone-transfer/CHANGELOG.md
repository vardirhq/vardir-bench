# Changelog

## Unreleased

### Added

- Added dedicated Rust backend modules for ADB operations, iOS device workflows, and shared process utilities.
- Added new desktop feature areas for iOS flows, workflow orchestration, settings, helper health contracts, and transfer/diagnostic controllers.
- Added compatibility-aware helper health handling so the UI can distinguish between unreachable helpers and incompatible helper API/schema versions.

### Changed

- Split the Tauri backend out of `main.rs` into focused modules, making the Android and iOS native flows easier to evolve independently.
- Refreshed the desktop wizard UI, journey panels, setup cards, advanced tools, and shared primitives with a cleaner, lighter visual system.
- Reorganized transfer and diagnostics logic around reusable hooks/controllers instead of keeping the behavior concentrated in the top-level app shell.

### Fixed

- Improved helper reconnect and reinstall flows to surface actionable compatibility errors instead of generic "helper unreachable" failures.
- Updated contacts/SMS transfer and battery diagnostic flows to enforce helper compatibility checks before continuing.
- Aligned tests and the Android helper local server behavior with the new helper health contract.
