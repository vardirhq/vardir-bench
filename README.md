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
