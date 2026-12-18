Here’s a game plan you can hand to Codex that won’t collapse the second an iPhone shows up and does iPhone things.

You already have Android transfer/backup/restore + diagnostics. Add iOS by treating it as **two separate worlds**:

1. **Apple-style migration (backup/restore)**: iOS→iOS “Clone” and full device restore/update
2. **Cross-platform transfer (data extraction + mapping)**: iOS→Android and Android→iOS (with caveats)

If you try to make iOS behave like Android, you’ll just reinvent sadness.

---

## 0) Guiding principles for iOS support

* **Never promise filesystem access**. iOS is not MTP.
* **Require unlock + Trust** for most workflows. If the screen is dead and it’s locked, your app can’t save them.
* **Treat encrypted backups as the default** if you want “complete” transfers (keychain/health-class data).
* **Expect iOS-version fragility**. Build a fallback path: “Windows VM with Apple Devices” remains your break-glass plan.

---

## 1) Architecture additions

### 1.1 Create an iOS backend abstraction

Add a new “Device Backend” layer that mirrors what you likely already have for Android (ADB/MTP):

**Interface (conceptual):**

* `detect_devices()`
* `get_device_info()`
* `pair(trust_required=true)`
* `backup_to_disk(encrypted=true, password?)`
* `restore_from_backup(backup_path, password?)`
* `update_firmware(keep_data=true)`
* `restore_firmware(wipe=true)`
* `extract_categories(photos, contacts, messages, …)` (optional, for cross-platform transfers)
* `install_bundle_to_device(...)` (optional/injection path)

### 1.2 Implement iOS backend as “thin wrapper over proven CLI tools”

Do not start by implementing the protocols yourself. Wrap tools and parse output.

Baseline components:

* `usbmuxd` (USB multiplexing service)
* `libimobiledevice` utilities (pair/info/backup access)
* `idevicerestore` (update/restore firmware using IPSW)

---

## 2) iOS feature set: Phase plan

### Phase A (Foundational): Detect, pair, trust, info

**Goal:** Your app can reliably see iPhones, display info, and report prerequisites.

Tasks:

* Device detection: list connected iOS devices (by UDID)
* Read: model identifier, iOS version, name, battery (limited), storage (limited)
* Pairing/trust state:

  * detect “needs trust”, “paired”, “pair record missing”, “locked”

UX:

* A single “Device readiness” panel:

  * ✅ Connected
  * ✅ Unlocked
  * ✅ Trusted
  * ✅ Paired
  * ⚠️ Passcode required
  * ⚠️ Trust prompt pending

Failure mapping you must implement:

* “Device locked” vs “not trusted” vs “cable/USB issue” vs “usbmuxd not running”

Deliverable:

* Stable detection + readiness reporting.

---

### Phase B (Core): iOS → Disk backup, Disk → iOS restore (Apple-style clone foundation)

**Goal:** Equivalent of your Android backup/restore, but iOS-flavored.

Backup modes:

1. **Encrypted backup** (default and recommended)
2. Unencrypted backup (allowed but clearly labeled “incomplete migration risk”)

Tasks:

* Backup creation:

  * Choose backup directory structure: `backups/<udid>/<timestamp>/`
  * Store metadata: device info, iOS version, encryption enabled, tool versions
* Backup password handling:

  * Prompt once, keep in memory only (do not store unless your org explicitly wants vaulting)
  * Validate password by attempting to read backup manifest after backup
* Restore:

  * Verify target device iOS version compatibility: restore is “older → newer” OK, “newer → older” no.
  * If target too old: run update path first (Phase C), then restore.

Deliverables:

* “Backup iPhone to disk”
* “Restore backup to iPhone”
* Basic “iOS→iOS clone” = backup old → restore new (plus optional update gate)

UX requirements:

* Separate progress phases:

  * Pairing
  * Preparing backup
  * Backing up (long)
  * Verifying
  * Restoring (long)
* Clear statement of exclusions:

  * Apple Pay, FaceID/TouchID, Secure Enclave data will not transfer (Apple design)

---

### Phase C: iOS Update and Restore (firmware)

**Goal:** Like Apple Devices/iTunes: update (keep data) or restore (wipe).

You need two operations:

* **Update**: install newest compatible signed iOS while keeping user data
* **Restore**: wipe and reinstall iOS (used for broken OS / passcode-locked refurbish workflows)

Tasks:

* Identify device mode:

  * normal vs recovery vs DFU (DFU support is a plus, not mandatory for v1)
* IPSW acquisition strategy:

  * Let `idevicerestore` handle download if you want the simplest start
  * Or integrate IPSW selection yourself later
* Implement two commands:

  * `update_firmware(keep_data=true)`
  * `restore_firmware(wipe=true)`
* Progress parsing:

  * `idevicerestore` outputs stages; parse and map to your own progress model
* Post-operation validation:

  * device reconnects with new iOS version
  * pairing may reset; prompt trust again if needed

Safety rails:

* Power warning: “Keep device plugged in. Don’t touch cable. Yes, humans ignore this.”
* USB stability check: discourage hubs, warn about flaky ports

Deliverables:

* “Update iPhone/iPad”
* “Restore iPhone/iPad (wipe)”
* Automatic “update target if too old for backup restore”

---

## 3) Transfers involving iOS

### 3.1 iOS → iOS

You will support two modes (like Picea):

**Mode 1: Clone (recommended)**

* Backup source (encrypted)
* Update target if needed
* Restore to target
* Done

**Mode 2: Selective transfer (optional later)**
This is where Picea “reads the device forever.” That’s because it has to:

* create or read a backup
* parse and normalize categories
* export only selected items
* optionally import into another device

If you want it later, do it as Phase E, not now.

Deliverable (now): iOS→iOS clone.

---

### 3.2 iOS → Android (selective transfer)

**Reality:** You cannot just “copy files.” You’ll extract categories and write them via Android APIs.

Minimum viable categories:

* Photos/Videos
* Contacts
* Calendars (optional)
* Messages (high effort, often limited)

Pipeline:

1. Create an iOS backup (encrypted preferred)
2. Parse backup into internal normalized model
3. Export categories:

   * Photos: export files + metadata where possible
   * Contacts: export vCard
   * Calendars: export ICS
4. Push to Android:

   * Photos: copy to DCIM / Pictures via MTP/ADB
   * Contacts: import vCard using Contacts provider (ADB/content provider route)
   * Calendars: import ICS or write events via provider

UX:

* Expect “Preparation/Reading iPhone” stage to be long.
* Show “Building transfer index” with item counts discovered.

Deliverable (MVP): photos + contacts.

---

### 3.3 Android → iOS (selective transfer)

This is the most annoying one to do well.

Minimum viable categories:

* Photos/Videos
* Contacts
* Calendars

Possible injection strategies (from least to most painful):

1. **Use iOS “file sharing” / document provider style injection** (limited usefulness)
2. **Use backup-then-restore injection** (more powerful but complex)

   * Construct an iOS backup-like structure containing desired items
   * Restore it (or merge into an existing backup then restore)
   * This is where tools often “create a restore from Android files” conceptually

MVP approach that’s actually shippable:

* Photos/Videos: import into Photos library is not a simple “drop into folder” on iOS.

  * The easiest reliable user-facing flow is: copy to an app container that supports file sharing, then user imports.
  * If you want true Photos library import, you’re back to backup manipulation territory.

So for MVP, be honest:

* Android → iOS: contacts + calendars are doable via structured injection; photos may be “transfer to Files/app, user imports” unless you implement backup-domain manipulation.

Deliverable (MVP): contacts + calendars, plus “media to Files (staging)” option.

---

## 4) Tooling integration strategy

### Phase 1: Subprocess wrapper (recommended)

* Ship with a dependency bundle or require packages
* Run commands, capture stdout/stderr, parse progress
* Advantages: fast to build, easy to update tooling, fewer crash vectors

Must implement:

* Tool presence checks at startup
* Version reporting in “About / Diagnostics”
* Clear error translations (don’t show raw tool spew to techs unless they expand logs)

### Phase 2: Library integration (optional later)

* Direct calls into libimobiledevice libs
* Less subprocess overhead, more control
* More engineering work, more maintenance when Apple changes things

---

## 5) Data model: “Normalized Transfer Format”

If you want cross-platform transfer without spaghetti, define a normalized schema:

* `PhotoItem { path, created_at, location?, album? }`
* `ContactItem { vcard }` (don’t reinvent contact schemas)
* `CalendarItem { ics }`
* `MessageItem { thread_id, participants, timestamp, body, attachments }` (only if you dare)

Then each pipeline is:

* Extractor (iOS backup parser / Android content providers)
* Normalizer
* Importer (Android provider writer / iOS injection method)

---

## 6) Testing plan

### Device matrix (minimum)

* iPhone on latest iOS you can get
* iPhone 1–2 major versions behind
* Locked device
* Not trusted device
* Recovery mode device

Test cases:

* Backup encrypted/unencrypted
* Restore onto same device
* Restore onto newer device
* Update then restore
* Update failure recovery (ends in recovery mode)
* iOS→Android photos+contacts
* Android→iOS contacts+calendar (and “media staging” if you do it)

Instrumentation:

* Always log:

  * tool versions
  * iOS version/model
  * operation stages + durations
  * failure reason classification

---

## 7) Suggested delivery roadmap (so you ship something)

1. **A: Detect/Trust/Pair + Info**
2. **B: iOS Backup/Restore to disk**
3. **C: iOS Update/Restore firmware**
4. **D: iOS→iOS Clone (backup+restore+update gate)**
5. **E: iOS→Android (photos+contacts)**
6. **F: Android→iOS (contacts+calendar + media staging)**
7. **G: Optional advanced: true Photos import + messages migration + selective iOS transfer**

---

## 8) What to tell stakeholders (so expectations don’t implode)

* iOS support is feasible on Linux but is **not Apple-supported**.
* iOS cross-platform transfers will always have **category limits** and **prep time**.
* Keep the Windows VM as a fallback for edge cases until you have real-world confidence.

---

If you paste this to Codex, it should be able to break it into epics and start implementing the iOS backend wrapper and readiness checks first, which is the part that prevents 80% of “it doesn’t work” tickets.
