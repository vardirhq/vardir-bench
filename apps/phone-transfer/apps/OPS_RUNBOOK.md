# Portlune Linux Ops Runbook

## Scope
- Linux-only desktop app (Tauri + Vite)
- Android helper app over ADB USB

## Preflight
- `adb` available on `PATH`
- At least one Android device with USB debugging enabled and authorized
- Java 17/21 and Android SDK available for helper builds
- Helper app target devices must be Android 7.0+ (API 24+)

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

## Common Failure Patterns
- `unauthorized` in `adb devices`: unlock phone and accept RSA prompt
- `device offline`: reconnect cable/port, restart adb server, relaunch helper
- `INSTALL_FAILED_OLDER_SDK`: phone Android version is below helper minimum (API 24)
- helper API unreachable: ensure service running and forward mapping exists:
  - `adb -s <serial> forward --list`

## Release Checklist (Linux)
1. `./scripts/ci-smoke.sh` passes
2. `./scripts/helper-api-smoke.sh <serial>` passes on at least one physical device
3. Phone-to-phone transfer dry run (contacts + one media module)
4. Phone-to-disk + disk-to-phone dry run
5. Verify `removeHelperAfter` behavior on results step
