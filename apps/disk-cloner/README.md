# Minimal Linux Disk Cloner

Minimal Linux Disk Cloner is a Linux-only desktop app for cloning drives and writing uncompressed disk images with GNU `dd`.

![Minimal Linux Disk Cloner main view](screenshots/main_view_screenshot.png)

Current version: `0.1.2`

Clone disk opens by default. Flash, create and restore images from the same screen. Open Advanced only when you need a diagnostic, recovery or cleanup tool.

## Why this exists

`dd` is powerful, fast, and dangerous. The goal of this app is not to replace it, but to make the workflow easier to read and harder to mess up by accident.

The app focuses on:

- clear source and target selection
- readable device metadata
- warnings for risky choices
- live progress during cloning
- optional post-clone verification
- a clean success or failure result

## Current feature set

- Linux disk discovery via `lsblk -J`
- single-screen source / target / clone flow
- custom device pickers with visible size, model, removable, and mounted indicators
- warnings for dangerous or suspicious clone setups
- real `dd` execution with live progress parsing
- optional full-device verification after clone
- guarded stop action during clone or verification
- pre-flight device revalidation immediately before starting
- text run report export after completion
- fake development mode for UI and workflow testing without root or real disks

## Operations and safety

Real runs require root access, GNU coreutils and util-linux with JSON `lsblk` support for `MOUNTPOINTS`, `RO` and `ROTA`. Install Zenity for the optional file picker, or enter an absolute path.

| Workflow | Input | Output |
| --- | --- | --- |
| Clone disk | Idle whole drive | Different drive of equal or greater size |
| Flash image | Nonempty ISO or IMG | Whole drive |
| Create image | Idle whole drive | New IMG, RAW or DD file |
| Restore image | Nonempty IMG, RAW or DD file | Whole drive |

**Writing a drive destroys existing data.** Review the model, serial and size, then type the exact destination path. MLDC rechecks device identity, capacity, active storage layers and mountpoints in Rust. Active swap and drives containing the mounted system are blocked, including for reads. Boot a separate live system to clone an installed OS. Never unplug a selected drive during a run.

Images are raw byte streams. The extension does not guarantee bootability or validate contents. Source image symlinks are rejected. Use a trusted location with enough free space for the entire source. New output files are private and owned by the launching account (normally root). MLDC never replaces existing image files. A stopped or failed run can leave partial output. Optional verification compares the source length byte for byte. Data beyond that length on a larger target remains untouched.

## Advanced

| Action | Utility and behavior |
| --- | --- |
| Disk health | `smartctl -H -A` from smartmontools. Review the log for attributes and any nonzero exit status. |
| Readability test | GNU `dd` reads the drive to `/dev/null` until the first error or end of disk. |
| Read benchmark | GNU `dd` uses direct I/O for the first GiB or the entire drive if smaller. No write test. |
| Recover data | GNU `ddrescue -n` makes a first pass into a new private folder. Keep `disk.img` and `disk.map` together. Incomplete maps are reported as partial recovery. Further passes require external tools. |
| Wipe disk | Rotating drives get one zero pass and a mandatory comparison. Nonrotating drives require `blkdiscard --secure`. Unsupported secure discard fails without fallback. Unknown media are blocked. |
| Remove signatures | `wipefs --all --lock=yes` removes visible whole-drive signatures, including partition tables. Data inside partitions may remain recoverable. |

Check how the drive reports rotation, especially through USB bridges. A logical overwrite cannot guarantee erasure of remapped blocks. Successful secure discard reflects device status and cannot independently certify physical erasure. Keep the app open until the run finishes.

The packaged `mldc` launcher now tries to request elevated privileges through `pkexec` on startup. If the desktop auth prompt is cancelled or `pkexec` is unavailable, the app still opens in normal user mode for device discovery and UI checks, but starting a real operation will fail.

## Running the app

Install dependencies:

```bash
npm install
```

Run the desktop app in normal development mode:

```bash
npm run tauri:dev
```

For actual real-device testing from the repo, build the debug app and run the binary with a desktop auth helper such as `pkexec`:

```bash
npm run tauri:build -- --debug
pkexec env \
  DISPLAY="$DISPLAY" \
  WAYLAND_DISPLAY="$WAYLAND_DISPLAY" \
  XAUTHORITY="$XAUTHORITY" \
  XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR" \
  DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS" \
  ./src-tauri/target/debug/mldc-tauri
```

## Fake development mode

For most UI work, fake mode is the right workflow:

```bash
npm run tauri:dev:fake
```

Fake mode:

- does not use `lsblk`
- does not require root
- does not invoke `dd`
- simulates operation progress using synthetic data and a 1 GiB input for flash and restore
- simulates optional verification

Use fake mode for:

- layout and styling
- modals and interactions
- progress and result screens
- warning presentation
- report export flow

Use real mode for:

- actual device discovery
- `dd` execution
- verification against real drives
- stop behavior against a real subprocess

## Tests

Run `cargo test --locked --manifest-path src-tauri/Cargo.toml` with Rust 1.87+ and the Tauri Linux development dependencies. The transfer smoke test uses GNU `dd` with temporary regular files. No test requires a real drive.

## Build commands

Frontend build:

```bash
npm run build
```

Desktop bundle:

```bash
npm run tauri:build
```

Native CachyOS / Arch package from the current working tree:

```bash
./packaging/cachyos/build-package.sh
```

This writes a real pacman package to `packaging/cachyos/` as
`mldc-0.1.2-1-x86_64.pkg.tar.zst`.

Install it with:

```bash
sudo pacman -U packaging/cachyos/mldc-0.1.2-1-x86_64.pkg.tar.zst
```

On KDE Plasma Wayland, the packaged launcher automatically sets
`WEBKIT_DISABLE_DMABUF_RENDERER=1` to avoid the common WebKitGTK/Tauri
`Error 71 (Protocol error) dispatching to Wayland display` crash on startup.
It also attempts a `pkexec` relaunch while preserving the active desktop
session variables so the packaged app can open with a Polkit password prompt
instead of requiring `sudo mldc`.

## Project structure

- `src/` — React frontend, styling, and app flow
- `src-tauri/` — Rust backend for device discovery, warnings, cloning, verification, and Tauri commands
- `assets/` — app assets
- `packaging/linux/` — Linux desktop entry template
- `packaging/cachyos/` — native pacman packaging for CachyOS / Arch

## Development notes

The frontend is built with:

- React
- Vite
- Tailwind CSS
- Framer Motion
- `react-icons`

The backend is built with:

- Rust
- Tauri
- `lsblk` for disk discovery
- `dd` for cloning
