# Portlune (Desktop)

Linux desktop transfer wizard (Tauri v2 + Vite + React + Tailwind) with real Android helper integration in desktop mode.

## Run (web)

```bash
cd apps/desktop
npm install
npm run dev
```

## Run (Tauri)

```bash
cd apps/desktop
npm install
npm run tauri:dev
```

## Run both (web + Tauri concurrently)

```bash
cd apps/desktop
npm install
npm run dev:both
```

Notes:

- `tauri dev` normally starts Vite via `beforeDevCommand`.
- `dev:both` runs Vite itself and sets `SKIP_VITE=1` so Tauri reuses the existing dev server.

## Smoke test (Linux)

From `apps/`, run:

```bash
./scripts/ci-smoke.sh
```

This validates:
- Desktop web production build
- Desktop logic tests
- Tauri backend compile + Rust unit tests
- Android helper debug assemble

For device-connected helper endpoint checks, run from `apps/`:

```bash
./scripts/helper-api-smoke.sh <adb-serial>
```

See the Linux ops checklist: `OPS_RUNBOOK.md`.

## Notes

- Real phone transfer requires Tauri desktop mode (`npm run tauri:dev` or `dev-with-helper.sh`).
- `npm run dev` (web-only) is for UI development only; transfer execution is blocked outside Tauri.
- Android helper currently supports Android 7.0+ (API 24+).
- Final validation still requires physical-device dry runs (see `OPS_RUNBOOK.md` release checklist).
- UI animations use `framer-motion` for step transitions.
