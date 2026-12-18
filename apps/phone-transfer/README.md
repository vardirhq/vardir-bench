> **In Vardir Bench.** Photos, videos and music from one Android phone to
> another now run inside Bench, from the technician's stick. The engine is
> `core` (`phonetransfer-core`, Rust, no UI); Bench's screens are
> `crates/bench/ui/phone_transfer.slint` and `crates/bench/src/phone_transfer.rs`.
> `testing/fake-phones` has two pretend phones for trying it without any.
>
> Still only in the desktop app below: contacts and SMS (they need the helper
> app, which is not built here and is still named `com.example.…`), backups to
> a folder, battery and charging tests, and iOS.

# phone-transfer

`phone-transfer` is a desktop-first device migration workspace focused on Android-to-Android transfer flows, assisted setup, and device diagnostics.

The repo is broader than the original proof-of-concept note suggests. It now includes a Tauri desktop app, transfer engine modules, helper-device integration, diagnostics flows, and iOS-related planning and safety work.

## Repository layout

- `apps/desktop`: main desktop application built with Tauri, React, and Vite
- `apps/helper-android`: helper Android app and related architecture notes
- `apps/scripts`: smoke scripts and operational helpers
- `apps/ROADMAP.md`: product and implementation direction
- `apps/OPS_RUNBOOK.md`: operational notes

## Desktop app scope

The desktop app currently includes code for:

- transfer workflow orchestration
- contacts/SMS and media transfer modules
- transfer checkpoints, compliance, handoff, and finalization logic
- battery and charging diagnostics
- helper-device session management and permission sync
- native ADB and filesystem integration
- workflow-specific UI for transfer and diagnostics

## Development

For the desktop app:

```bash
cd apps/desktop
npm install
npm run dev
```

To run the native Tauri shell:

```bash
cd apps/desktop
npm run tauri:dev
```

Useful desktop commands:

```bash
npm run build
npm run typecheck
npm run test:logic
npm run tauri:build
```

## Notes

- This repo is still product-in-progress and contains planning documents alongside implementation.
- The desktop app is the current center of gravity.
- The helper Android app and iOS planning files indicate a broader assisted-transfer system, not just a single desktop UI mock.
