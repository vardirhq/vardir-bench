# Cleanroom

Cleanroom finds junk apps on Android phones over USB: fake cleaners,
boosters, launchers, antivirus and ad spam. The technician removes the ones
they pick, and the customer gets a report in English or Norwegian.

It runs inside [Vardir Bench](../../README.md), from the technician's USB
stick. Its screens are Bench's `crates/bench/ui/cleanroom.slint` and
`crates/bench/src/cleanroom.rs`.

## What's here

| Folder | What it is |
|---|---|
| `core` | The engine, `cleanroom-core`: talks to the phone through adb, scores apps against the rules, removes apps, writes reports and PDFs. No UI. |
| `data/rules` | The junk-app rules: known bad packages, keywords and trusted vendors. Built into the engine; `CLEANROOM_RULES_DIR` points it at other copies while editing them. |
| `platform-tools` | Google's adb for Windows and Linux. On the stick it goes next to Bench as `platform-tools/`. Check Google's terms for redistributing it before selling sticks. |
| `testing/fake-phone` | A pretend adb for trying the screens without a phone, on Linux. |
| `android-spike` | An experiment with adb from a phone instead of a PC. |
| `docs` | How detection is meant to work, and the product notes. |

The Tauri and Electron desktop app that came before Bench was removed once
Bench had its screens; it is in the history before that commit.

## Checks

```sh
cd core
cargo fmt --check
cargo clippy
cargo test
```
