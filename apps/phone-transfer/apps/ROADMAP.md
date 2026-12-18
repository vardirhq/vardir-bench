# Portlune Feature Roadmap

This roadmap captures the next major functionality requested for the app.

## Locked Feature Set

The following features are in-scope:

1. Clone setup (new phone onboarding)
2. App migration assistant
3. Encrypted backups
4. Device health suite (beyond battery)
5. Phone cleanup mode
6. Policy/compliance mode

## Recommended Build Order

Build in this order to minimize rework:

1. Encrypted backups
2. Policy/compliance mode
3. Clone setup
4. App migration assistant
5. Phone cleanup mode
6. Device health suite

Rationale:
- `Encrypted backups` and `Policy/compliance` define data/security constraints that affect all other flows.
- `Clone setup` and `App migration assistant` depend on stronger metadata and reporting surfaces.
- `Cleanup` and expanded `Health suite` are easier once migration and reporting are stable.

## Milestone A: Secure Backup Foundation

### A1. Encrypted backups
Goal:
- All backup artifacts can be encrypted at rest with user-controlled passphrase.

Scope:
- Add backup encryption toggle and passphrase prompt in backup flow.
- Encrypt `manifest.json`, contacts/SMS JSON, and staged media package.
- Add restore-time decrypt prompt and validation errors.
- Add key-derivation and authenticated encryption (AES-GCM or equivalent).

Acceptance criteria:
- Backup folder contains no readable plaintext user data when encryption is enabled.
- Restore fails safely with wrong passphrase and never writes partial decrypted output.
- Phone->disk and disk->phone paths still pass smoke tests.

### A2. Policy/compliance mode
Goal:
- Provide an operator mode for regulated environments.

Scope:
- Add compliance mode toggle in settings/demo controls.
- Redact PII in logs/reports (phone numbers, names, message snippets).
- Produce auditable transfer report with deterministic fields.
- Add optional signed report hash output.

Acceptance criteria:
- Redacted logs never include raw contact names/phone numbers/SMS bodies.
- Report export includes compliance flag and redaction state.
- Existing transfer diagnostics remain usable with redacted output.

## Milestone B: Migration Experience

### B1. Clone setup
Goal:
- Turn transfer into guided "new phone setup" flow.

Scope:
- Add checklist engine for setup tasks after data transfer:
  - account sign-in
  - lock screen
  - notification settings
  - accessibility
  - launcher/default apps
- Persist checklist progress to report.

Acceptance criteria:
- User can complete and revisit checklist steps.
- Final report includes completed/pending setup tasks.

### B2. App migration assistant
Goal:
- Help users reinstall equivalent apps on target phone.

Scope:
- Enumerate source package list (best effort via adb shell/package manager).
- Compare with target installed packages.
- Generate install suggestions and open Play Store links on target when possible.

Acceptance criteria:
- Assistant produces a deterministic "missing apps" list.
- User can copy/export list and trigger install actions where supported.

### B3. Phone cleanup mode
Goal:
- Safely clean source phone after successful migration.

Scope:
- Add optional cleanup flow gated behind explicit confirmations.
- Actions (opt-in per category):
  - remove helper
  - remove transfer staging folders
  - delete duplicate exported artifacts
- Add dry-run preview before execution.

Acceptance criteria:
- No destructive action without explicit confirmation.
- Dry-run and executed results are logged in report.

## Milestone C: Device Health Suite

### C1. Device health suite (expanded)
Goal:
- Extend diagnostics beyond battery health.

Scope:
- Add diagnostics modules:
  - storage pressure and I/O sanity
  - thermal trend snapshot
  - charge speed sample (best effort)
  - USB link stability
- Aggregate into a simple "Device condition" summary.

Acceptance criteria:
- Each module returns pass/warn/fail with a plain-language explanation.
- Result summary can be exported with transfer report.

## Technical Notes

- Keep web mode as simulator for these features unless explicitly implementing web parity.
- New functionality must remain behind Tauri path where ADB/helper is required.
- Add targeted logic tests for each feature's core decision logic before UI polish.

## Immediate Next Implementation

Start with `Encrypted backups (A1)`:
- It is the highest leverage foundation for requested features 5 and 8.
- It introduces the least ambiguity in behavior and can be verified quickly.
