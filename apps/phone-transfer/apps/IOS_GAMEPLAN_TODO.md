# iOS Support Execution Checklist

Source: [IOS_GAMEPLAN.md](./IOS_GAMEPLAN.md)

## How to use this file
- Mark tasks as complete with `[x]`.
- Add owner initials and date next to completed items if needed.
- Keep this file as the single source of truth for delivery status.

## 0) Program Setup
- [ ] Confirm scope boundaries:
  - [ ] iOS->iOS Clone (backup/restore/update gate) in-scope
  - [ ] iOS->Android selective transfer (photos + contacts) in-scope
  - [ ] Android->iOS selective transfer (contacts + calendars + media staging) in-scope
  - [ ] True iOS Photos import and full messages migration out-of-scope for MVP
- [ ] Define success metrics:
  - [ ] First-time success rate target per operation
  - [ ] Mean time to complete backup/restore/update
  - [ ] Failure classification coverage target
- [ ] Define release gates:
  - [ ] Internal alpha gate
  - [ ] Technician beta gate
  - [ ] GA gate

## 1) Architecture Foundations
### 1.1 Backend abstraction
- [ ] Add iOS backend interface
  - [x] `detect_devices()`
  - [x] `get_device_info()`
  - [x] `pair(trust_required=true)`
  - [x] `backup_to_disk(encrypted=true, password?)`
  - [x] `restore_from_backup(backup_path, password?)`
  - [ ] `update_firmware(keep_data=true)`
  - [ ] `restore_firmware(wipe=true)`
  - [ ] `extract_categories(...)` placeholder
  - [ ] `install_bundle_to_device(...)` placeholder
- [ ] Add backend capability flags (supported/unsupported by platform/tooling)
- [x] Add typed error model for iOS operations
- [ ] Add operation-stage progress model (pairing/preparing/running/verifying/finalizing)

### 1.2 Tool wrapper layer (subprocess-first)
- [ ] Implement subprocess runner with:
  - [x] timeout support
  - [x] stdout/stderr capture
  - [ ] cancellation support
  - [ ] structured command logging (with redaction)
- [ ] Add wrappers for:
  - [x] `usbmuxd` health check
  - [x] `libimobiledevice` tooling checks
  - [x] `idevicerestore` invocation
- [x] Add startup dependency checks
- [x] Add tool version reporting endpoint/UI hook
- [x] Add "raw output" expandable diagnostics view

## 2) Phase A - Detect, Trust, Pair, Info
### 2.1 Device detection and state
- [x] Implement iOS device discovery by UDID
- [x] Map and display trust/pair/lock prerequisites
- [ ] Detect and differentiate states:
  - [x] connected + ready
  - [x] connected + locked
  - [x] connected + not trusted
  - [x] connected + pair record missing
  - [x] cable/USB instability
  - [x] `usbmuxd` unavailable

### 2.2 Device information
- [ ] Read and surface:
  - [x] model identifier
  - [x] iOS version
  - [x] device name
  - [ ] battery (if available)
  - [ ] storage (if available)
- [x] Add graceful fallback UI when fields are unavailable

### 2.3 Readiness panel UX
- [x] Add "Device readiness" checklist UI:
  - [x] Connected
  - [x] Unlocked
  - [x] Trusted
  - [x] Paired
  - [x] Passcode required (warning)
  - [x] Trust prompt pending (warning)
- [x] Add clear remediation steps per failed check

### 2.4 Phase A exit criteria
- [ ] Stable detection across reconnects
- [ ] Correct state classification in known failure scenarios
- [ ] Internal demo with at least 2 real iPhones

## 3) Phase B - iOS Backup/Restore to Disk
### 3.1 Backup workflow
- [ ] Implement backup directory convention:
  - [x] `backups/<udid>/<timestamp>/`
- [ ] Persist backup metadata:
  - [x] source UDID
  - [x] model/iOS version
  - [x] encrypted flag
  - [x] tool versions
  - [x] operation timestamps
- [x] Implement encrypted backup as default
- [x] Implement unencrypted backup option with explicit risk warning

### 3.2 Backup password handling
- [x] Prompt for password when required
- [x] Keep password in memory only
- [x] Ensure password redaction in logs
- [x] Validate backup readability after completion

### 3.3 Restore workflow
- [x] Implement backup selection UI
- [x] Validate backup compatibility with target device
- [ ] Validate iOS version direction:
  - [x] older backup -> newer iOS allowed
  - [x] newer backup -> older iOS blocked
- [x] Add restore flow with stage progress mapping

### 3.4 UX and safety
- [x] Add operation stages:
  - [x] Pairing
  - [x] Preparing backup
  - [x] Backing up
  - [x] Verifying
  - [x] Restoring
- [x] Add exclusions banner:
  - [x] Apple Pay not transferred
  - [x] FaceID/TouchID not transferred
  - [x] Secure Enclave data not transferred

### 3.5 Phase B exit criteria
- [ ] Backup success on encrypted and unencrypted modes
- [ ] Restore success to same device model
- [ ] Restore compatibility checks validated

## 4) Phase C - iOS Update and Firmware Restore
### 4.1 Update/restore operations
- [ ] Implement device mode detection:
  - [x] normal
  - [x] recovery
  - [x] DFU (optional for v1, but detection preferred)
- [x] Implement `update_firmware(keep_data=true)`
- [x] Implement `restore_firmware(wipe=true)`
- [x] Implement post-operation reconnect verification

### 4.2 IPSW and progress
- [ ] Decide initial IPSW strategy:
  - [x] delegated download via tool
  - [ ] explicit IPSW management backlog item
- [x] Parse and map firmware progress stages
- [x] Handle pairing/trust reset after update/restore

### 4.3 Safety rails
- [x] Add power/cable warnings preflight
- [x] Add USB stability warning (hub/port quality)
- [x] Add explicit "wipe confirms data loss" confirmation for restore

### 4.4 Phase C exit criteria
- [ ] Update success with data retained
- [ ] Restore success with wipe path
- [ ] Recovery-mode fallback tested

## 5) Phase D - iOS->iOS Clone
- [ ] Implement clone orchestrator:
  - [ ] source backup (encrypted default)
  - [ ] target iOS compatibility check
  - [ ] update gate if target too old
  - [ ] restore to target
- [ ] Add single guided clone UI
- [ ] Add clone report output (stages, durations, result)
- [ ] Add failure recovery actions (retry from stage)
- [ ] Phase D exit criteria:
  - [ ] one-click happy path works on at least 2 device pairs

## 6) Phase E - iOS->Android Selective Transfer (MVP)
### 6.1 Extraction and normalization
- [ ] Create backup-driven extraction pipeline
- [ ] Parse and normalize:
  - [ ] photos/videos
  - [ ] contacts
- [ ] Add "building transfer index" stage with discovered counts

### 6.2 Android import path
- [ ] Export contacts as vCard
- [ ] Import contacts to Android provider
- [ ] Export media with metadata where possible
- [ ] Copy media to Android destination (DCIM/Pictures path strategy)

### 6.3 UX and validations
- [ ] Show category-by-category progress
- [ ] Show final migrated counts by category
- [ ] Add partial-success reporting (with failed item count)

### 6.4 Phase E exit criteria
- [ ] photos+contacts migration works on sample datasets

## 7) Phase F - Android->iOS Selective Transfer (MVP)
### 7.1 MVP scope implementation
- [ ] Contacts transfer path
- [ ] Calendars transfer path
- [ ] Media staging to Files/app container path
- [ ] Explicit UX copy: photos may require manual import step

### 7.2 Injection strategy hardening
- [ ] Define and implement initial injection method
- [ ] Validate target iOS compatibility constraints
- [ ] Add rollback/retry behavior for partial failures

### 7.3 Phase F exit criteria
- [ ] contacts+calendars success
- [ ] media staging success with user confirmation flow

## 8) Shared Data Model - Normalized Transfer Format
- [ ] Define `PhotoItem`
- [ ] Define `ContactItem` (vCard-centric)
- [ ] Define `CalendarItem` (ICS-centric)
- [ ] Define `MessageItem` placeholder (future)
- [ ] Build extractor -> normalizer -> importer pipeline contracts
- [ ] Add schema validation tests

## 9) Error Handling and Diagnostics
- [ ] Implement user-safe error mapping (no raw tool spew by default)
- [ ] Add expandable advanced logs for technicians
- [ ] Add consistent failure categories:
  - [ ] device_locked
  - [ ] trust_required
  - [ ] pair_missing
  - [ ] usb_unstable
  - [ ] backend_tool_missing
  - [ ] ios_version_incompatible
  - [ ] operation_timeout
  - [ ] unknown
- [ ] Add troubleshooting suggestions per category

## 10) Security and Privacy
- [ ] Confirm password handling policy (memory-only by default)
- [ ] Confirm whether any org-level vaulting is required
- [ ] Implement secret redaction in all logs
- [ ] Define retention policy for operation logs and metadata
- [ ] Add secure cleanup command for temp artifacts

## 11) Testing Plan
### 11.0 Local simulation
- [x] Add mock iOS backend mode for UI/flow testing without physical iPhone

### 11.1 Device matrix
- [ ] Latest iOS device
- [ ] iOS device 1-2 major versions behind
- [ ] locked device scenario
- [ ] not-trusted scenario
- [ ] recovery mode scenario
- [ ] DFU mode scenario

### 11.2 Test cases
- [ ] backup encrypted
- [ ] backup unencrypted
- [ ] restore same device
- [ ] restore to newer device
- [ ] update then restore
- [ ] update failure -> recovery flow
- [ ] iOS->Android photos+contacts
- [ ] Android->iOS contacts+calendars(+media staging)
- [x] Add parser/classification unit tests for readiness/mode/firmware stage mapping

### 11.3 Instrumentation checks
- [ ] Log tool versions
- [ ] Log iOS version/model
- [ ] Log stage durations
- [ ] Log classified failure reason

## 12) Packaging and Operations
- [ ] Decide dependency distribution model:
  - [ ] bundled tools
  - [ ] system package requirements
- [ ] Add installer/runtime checks for required tools
- [ ] Add "About" page diagnostics for iOS backend environment
- [ ] Add fallback SOP to Windows VM with Apple Devices

## 13) Documentation and Stakeholder Messaging
- [ ] Draft technician-facing iOS limitations doc
- [ ] Draft customer-facing expectations script
- [x] Draft internal support runbook for common iOS failures
- [ ] Add explicit statement:
  - [ ] Linux iOS path is not Apple-supported
  - [ ] category limits for cross-platform transfer
  - [ ] fallback path retained until confidence threshold met

## 14) Roadmap Milestones
- [ ] Milestone A complete: Detect/Trust/Pair + Info
- [ ] Milestone B complete: Backup/Restore
- [ ] Milestone C complete: Update/Restore firmware
- [ ] Milestone D complete: iOS->iOS Clone
- [ ] Milestone E complete: iOS->Android photos+contacts
- [ ] Milestone F complete: Android->iOS contacts+calendar+media staging
- [ ] Milestone G complete (optional): advanced selective + messages + deeper iOS import
