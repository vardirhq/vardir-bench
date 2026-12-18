# Vardir Bench

Tools for the repair bench: scan, clean, move and clone, with nothing hidden.

Four technician tools in one repository. Each kept its full history when it moved here.

| App | What it does | Came from |
|---|---|---|
| [`apps/barcode`](apps/barcode) | Send a scanned key or serial from a phone to any PC's browser | `vardirhq/barcode` |
| [`apps/cleanroom`](apps/cleanroom) | Find and remove junk apps on Android phones over ADB, with a report | `vardirhq/cleanroom` |
| [`apps/profile-port`](apps/profile-port) | Move a Windows user's files and settings to a new PC from a USB stick | `vardirhq/profile-port` |
| [`apps/disk-cloner`](apps/disk-cloner) | Clone drives and write disk images on Linux | `vardirhq/minimal-linux-disk-cloner` |

The disk cloner's history here leaves out a Rust dependency cache, package build output and release archives that were committed by mistake under `packaging/cachyos/`. The original repository still has them.

## Status

The apps still build the way they did in their own repositories: see each app's README. Their CI workflows under `apps/*/.github/` don't run from here yet; they move to the root once the shared build is set up.

## Building Bench

Bench is one Rust program with a Slint interface (`crates/bench`), sharing
design parts from `crates/bench-ui`. The colours, spacing and type come from
`design/tokens.json`.

```sh
cargo run -p bench                 # run it (add --theme light for the light theme)
cargo xtask tokens                 # regenerate crates/bench-ui/ui/theme.slint after editing tokens.json
cargo xtask tokens --check         # fail if theme.slint is out of date (for CI)
```

Bench reads recent jobs from `bench-data/jobs.jsonl` next to the program, so
everything stays on the stick. Each tool adds a line when a job finishes,
with a ticket number at most, never a customer's name.

### Tools in Bench

| Tool | State |
|---|---|
| profile-port | In Bench. Its logic is `apps/profile-port/crates/flow`, shared with profile-port's own desktop app; Bench's screens are `crates/bench/ui/profile_port.slint` and `crates/bench/src/profile_port.rs`. |
| cleanroom | In Bench. Its logic is `apps/cleanroom/core`; Bench's screens are `crates/bench/ui/cleanroom.slint` and `crates/bench/src/cleanroom.rs`. On the stick, `apps/cleanroom/platform-tools` goes next to Bench as `platform-tools/`. |
| phone-transfer | In Bench: photos, videos, music, contacts and text messages from one Android phone to another. Its logic is `apps/phone-transfer/core`; Bench's screens are `crates/bench/ui/phone_transfer.slint` and `crates/bench/src/phone_transfer.rs`. Contacts and messages go through a helper app installed for the transfer and removed after (`apps/phone-transfer/apps/helper-android`); on the stick, `apps/phone-transfer/helper/phone-helper.apk` goes in `helpers/`. Battery tests and iOS are still only in the old app under `apps/phone-transfer/apps`. |
| disk cloner | Not yet: still its own app under `apps/`. |

To try profile-port without a USB drive, point it at a folder:
`PROFILEPORT_DRIVES=/path/to/folder cargo run -p bench`.

To try cleanroom without a phone, on Linux, use the pretend adb:
`CLEANROOM_RESOURCE_DIR=apps/cleanroom/testing/fake-phone cargo run -p bench`.

To try phone-transfer without phones, on Linux, make two pretend ones and
point Bench at them:
`apps/phone-transfer/testing/fake-phones/seed`, then
`BENCH_PLATFORM_TOOLS=apps/phone-transfer/testing/fake-phones/platform-tools cargo run -p bench`.

Phone tools share `crates/bench-adb`: adb from the stick, its key kept on
the stick, its server stopped when Bench closes.

### Checks

```sh
cargo fmt --all -- --check
cargo xtask tokens --check
cargo clippy -p bench -p bench-ui -p bench-adb -p xtask --all-targets -- -D warnings
cargo test -p bench -p bench-adb
# Windows code, from Linux (CARGO_FEATURE_PURE skips blake3's C code, which needs MSVC):
CARGO_FEATURE_PURE=1 cargo clippy -p bench --target x86_64-pc-windows-msvc -- -D warnings
```

profile-port keeps its own checks; see `apps/profile-port/AGENTS.md`. The
phone engines test on their own (`cd apps/phone-transfer/core && cargo test`,
likewise `apps/cleanroom/core`), and the Android helper builds with
`apps/phone-transfer/apps/helper-android/scripts/build-apk.sh`.
