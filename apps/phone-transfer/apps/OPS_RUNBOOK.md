# Portlune Linux Ops Runbook

## Scope
- Linux-only desktop app (Tauri + Vite)
- Android helper app over ADB USB
- Technician-beta iOS wipe restore on recent iPhones

## Preflight
- `adb` available on `PATH`
- At least one Android device with USB debugging enabled and authorized
- Java 17/21 and Android SDK available for helper builds
- Helper app target devices must be Android 7.0+ (API 24+)
- iOS wipe restore requires `curl`, `idevice_id`, `ideviceinfo`, `idevicerestore`, and `irecovery` on `PATH`
- iOS wipe restore is Linux-only and should be run only on a stable host with direct USB connection and reliable power

## Build + Test Smoke
From `apps/`:

```bash
./scripts/ci-smoke.sh
```

Checks performed:
- Desktop production web build
- Desktop logic test harness (`test:logic`)
- Tauri backend compile + Rust unit tests
- Android helper debug assemble

## Helper API Smoke (with connected phone)
From `apps/`:

```bash
./scripts/helper-api-smoke.sh <adb-serial> [local-port]
```

Examples:
- `./scripts/helper-api-smoke.sh R58M123ABC`
- `./scripts/helper-api-smoke.sh R58M123ABC 27184`

What it validates:
- Helper launch + service start command path
- ADB forward setup
- Basic helper endpoints: `/v1/health`, `/v1/session`, `/v1/session/ping`, `/v1/permissions`, `/v1/counts`

## iOS Wipe Restore Procedure (Technician Beta)
1. Enable `Settings > iOS > Enable iOS Wipe Restore (Technician Beta)`.
2. Connect the iPhone directly to the Linux host. Do not use hubs or unstable front-panel ports.
3. Open `iOS Update & Repair`, select the device, and choose `Wipe Restore`.
4. Wait for restore preflight to complete. The app will block if:
   - required tools are missing
   - the device is not visible
   - the phone is not trusted/paired in normal mode
   - the device is in an unsupported mode
   - a signed IPSW cannot be resolved, downloaded, or verified
5. Recovery mode and DFU mode are valid wipe-restore entry points. In those modes the app identifies the device by ECID and bypasses trust/pair requirements.
6. Review the resolved IPSW version/build and the preflight checks in the confirmation dialog.
7. Confirm the destructive warning and type the displayed confirmation token before starting the restore.
8. Keep the cable connected until the result screen reports completion or a classified failure.

## iOS Failure Recovery
- `preflight_failed`: fix the failed check before retrying. Do not force the restore.
- `not_trusted` or `locked`: unlock the phone, accept Trust, and retry the preflight.
- `connection_error` or `reconnect_timeout`: move to a direct USB port, avoid hubs, and retry after the phone is visible again.
- `ipsw_resolution_failed`, `ipsw_download_failed`, or `ipsw_integrity_failed`: retry on a stable network. If needed, remove the cached IPSW and rerun preflight.
- `restore_failed`: inspect the advanced restore log, keep the device connected, and retry from recovery mode or DFU mode.

## Common Failure Patterns
- `unauthorized` in `adb devices`: unlock phone and accept RSA prompt
- `device offline`: reconnect cable/port, restart adb server, relaunch helper
- `INSTALL_FAILED_OLDER_SDK`: phone Android version is below helper minimum (API 24)
- helper API unreachable: ensure service running and forward mapping exists:
  - `adb -s <serial> forward --list`
- iOS wipe restore should not be treated as consumer-safe; keep it in technician-beta scope until recent-device validation is complete

## Release Checklist (Linux)
1. `./scripts/ci-smoke.sh` passes
2. `./scripts/helper-api-smoke.sh <serial>` passes on at least one physical device
3. Phone-to-phone transfer dry run (contacts + one media module)
4. Phone-to-disk + disk-to-phone dry run
5. Verify `removeHelperAfter` behavior on results step
6. iOS wipe restore validated on recent iPhones in normal mode, recovery mode, and DFU mode
7. iOS restore failure guidance exercised for at least one network/download failure and one reconnect failure
