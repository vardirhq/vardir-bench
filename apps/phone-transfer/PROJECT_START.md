## Tauri app kickoff: what we’re building (before it does anything)

You’re starting with a **desktop wizard app** that *looks and feels* like the final transfer tool, but is initially **pure UI + fake data**. Basically: a slick control panel for an Android transfer process that doesn’t exist yet. Humans love building the cockpit before the airplane, and for once that’s actually smart.

---

## What it is

A **Linux desktop application** (Tauri) that will eventually:

* Detect two Android devices (source + target)
* Guide the user through a step-by-step transfer flow
* Install/coordinate a helper app on both phones
* Orchestrate the transfer and show progress + results
* Generate a clear transfer report

But **Phase 1 is design-only**:

* No ADB
* No helper APK
* No real transfers
* Just a believable wizard flow with realistic states

---

## Tech stack summary (desktop)

### Runtime / shell

* **Tauri (v2)**
  Native desktop shell + Rust backend, lightweight compared to Electron.

### Frontend (design-first)

* **Vite**
* **React**
* **Tailwind CSS**
* (Optional later) **Framer Motion** for smooth step transitions
* (Optional) component primitives:

  * Headless UI / Radix (if you want)
  * Or your own components (also fine)

### Backend (later, not now)

* **Rust (Tauri commands)** to handle:

  * ADB device detection
  * Port forwarding
  * Transfer orchestration
  * Hash verification
  * Logging and reports

---

## What we’re designing first (UI scope)

We’re building the full wizard experience up front, using **mock data** to simulate real-world conditions:

### Core screens (MVP UI)

1. **Welcome**
2. **Connect devices** (source/target slots + status pills)
3. **Pre-flight checks** (battery, storage, cable, verify toggle)
4. **Install helper app** (step progress per device)
5. **Permissions checklist** (contacts/media/SMS states)
6. **Select what to transfer** (checkbox modules)
7. **Transfer progress** (phases + logs panel)
8. **Results + report summary** (what transferred / skipped / failed)

### States we must design for

* No devices
* One device
* Two devices
* Unauthorized device
* Offline device
* Not enough storage
* Permission denied
* Transfer interrupted + retry
* Partial success with clear reasons

This is where we define the product’s personality: **honest, explicit, service-friendly**.

---

## Deliverable of this phase

A working Tauri app that:

* Runs on Kubuntu
* Looks polished
* Lets you click through the entire experience
* Uses a fake “transfer engine” that simulates:

  * time remaining
  * progress phases
  * random failures
  * partial results

So when you later wire in ADB + helper app, you’re not still arguing about UI structure.

---

## Suggested repo structure (simple, scalable)

* `apps/desktop/`

  * Tauri + Vite + React + Tailwind
  * Wizard pages + components
  * Mock device/transfer simulator
* `apps/helper/` (later)

  * Android Kotlin helper app
* `schemas/` (optional)

  * JSON contracts for device info, permissions, report format

---

## Why this approach is correct

* You lock in the UX and messaging early (the “what we promise” part)
* You avoid Android Studio until you have a UI worth connecting to
* You can hand colleagues a runnable prototype and get feedback fast
* You reduce the chance the project dies in permission/ADB chaos

Next step is straightforward: scaffold the Tauri app and implement the wizard with mock state.