# Design Guidelines — Android Transfer Wizard (Desktop)

This app is a **customer-service workflow tool** (like Picea / Apple device setup tools), not a developer utility.
It must look **clean, calm, trustworthy, and professional**.

## Product vibe
- **Guided wizard**, not a dashboard
- **Enterprise retail/service** aesthetic
- Calm, neutral, “safe to use with a customer watching”
- Minimal visual noise, generous whitespace

## Non-negotiables
- No “dev tool” look
- No terminal UI as the main view
- No default dark “hacker” theme
- No dense admin tables
- No left-nav full of options

## Layout rules
### Primary layout: Wizard
- Centered main container: `max-w-[900px] w-full mx-auto`
- Stepper on the left (or top on narrow screens)
- Step content on the right
- Sticky bottom action bar with **Back** + **Next/Continue** (primary CTA)

### Header
- Simple top bar: app name + subtle help link
- No clutter, no extra nav items

### Content structure
- Use **cards** for sections
- Each screen: one main purpose, minimal distractions
- Always show:
  - What is happening now
  - What the user needs to do next
  - What’s required to continue

## Typography & spacing
- Use modern sans font stack (system UI)
- Title: 28–32px
- Section headers: 16–18px
- Body: 14–16px
- Spacing must be generous:
  - Cards: `p-6` or `p-8`
  - Layout gaps: `gap-4` to `gap-6`
  - Avoid cramped UI

## Colors & styling
- Neutral surfaces: white / light gray backgrounds
- Subtle borders: `border-slate-200/70` style
- Soft shadows only: no heavy drop shadows
- Rounded corners: `rounded-xl` or `rounded-2xl`
- One accent color for primary CTA and highlights (do not overuse)

## Components (preferred)
### Stepper
- Shows 7–9 steps max
- Current step is clearly highlighted
- Completed steps show a check icon
- Steps should read like a workflow (plain language)

### Status pills
Use calm, readable pills:
- Connected
- Waiting
- Needs attention
- Blocked

### Permission checklist
- Use individual permission cards with:
  - Name + short explanation
  - Status
  - Action button when needed
- Never show raw permission codes to the user

### Progress screen
- One big progress bar
- Current phase label (Indexing, Copying, Importing, Finalizing)
- ETA is optional; avoid fake precision

### Logs
- Logs are **never** the main UI
- Put logs behind a collapsed “Advanced details” accordion

### Results & report
- Summary list with:
  - ✅ success items
  - ⚠ partial items (with reason)
  - ❌ skipped/blocked (with reason)
- Provide “Save report” as secondary action
- Provide “Remove helper app from both phones” (default ON)

## Copy rules (tone)
- Plain language, calm, helpful
- No developer jargon
- No blaming the user
- Be honest about limitations (“Android restricts some app data”)
- Use concise instructions

## UX rules
- Every step must have a clear primary action
- Disable “Continue” when prerequisites are not met, and explain why
- Prefer progressive disclosure: show complexity only when needed
- Error states must be actionable:
  - what happened
  - why it happened (in plain language)
  - what to do next

## Do / Don’t
### Do
- Use a wizard flow with clear steps
- Use cards, whitespace, and calm styling
- Hide advanced info behind disclosure
- Use friendly status indicators and helpful microcopy

### Don’t
- Build a dashboard layout with sidebars and tables
- Show terminal-like logs by default
- Use monospace fonts for normal UI
- Add “developer settings” all over the UI
- Make it look like an admin panel or IDE plugin

## Reference screens (must exist)
- Welcome
- Connect devices (Source + Target)
- Pre-flight checks (battery/storage/cable)
- Install helper app (both devices)
- Permissions checklist (both devices)
- Select content to transfer
- Transfer progress (phases + optional advanced logs)
- Results + report summary

## Implementation notes (Tailwind)
- Prefer: `bg-white`, `border`, `rounded-2xl`, `shadow-sm`, `text-slate-900`
- Keep controls large enough for quick service use
- Avoid “data dense” UIs; use vertical rhythm

---

If a generated UI looks like a dev tool, it is wrong. Redesign it to match the above.