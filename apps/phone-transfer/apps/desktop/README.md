# Phone Transfer (Desktop POC)

UI-first proof of concept for a Linux desktop transfer wizard (Tauri v2 + Vite + React + Tailwind).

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

## Notes

- This is a **mock** wizard: no ADB, no APK install, no real transfers.
- The “transfer engine” is a simulator that can fail/partially succeed to exercise UI states.
- UI animations use `framer-motion` for step transitions.
