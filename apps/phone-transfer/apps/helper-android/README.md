# Bench phone helper (Android)

A small app that Bench installs on both phones for the length of a transfer,
to copy contacts and text messages, which adb cannot reach by itself. Bench
uninstalls it again afterwards. The built app is
`apps/phone-transfer/helper/phone-helper.apk`; on the stick it goes in
`helpers/phone-helper.apk` next to Bench.

## What it does

- Exports the contacts kept only on the phone or its SIM, with their numbers,
  e-mail addresses, addresses, notes, birthdays and photos. Contacts in an
  account that syncs them (Google, Samsung, WhatsApp…) are counted but left
  out: they come back when the customer signs in on the new phone, and copying
  them too would double every one.
- Exports text messages (SMS). Picture and group messages (MMS) are not copied.
- Imports both on the new phone, skipping what is already there, so a second
  run adds nothing twice.

Writing text messages needs the phone's "default SMS app" role. Bench gives it
to the helper (`cmd role` on Android 10 and later, the secure setting and
`appops` before that) only for the import, then hands it back to the phone's
own app. The helper has what Android requires of an SMS app; a text that
arrives in those seconds is saved to the inbox.

## How it is kept safe

- **No internet permission.** Nothing it reads can leave the phone except
  through the cable.
- **Reachable only through adb.** It listens on the abstract socket
  `@bench-phone-helper`, which Bench reaches with
  `adb forward tcp:0 localabstract:bench-phone-helper`, and serves only
  connections from adb itself (the shell user, or root). Other apps on the
  phone are turned away before anything is read.
- **A token for each session.** Bench starts the service with a fresh random
  token (`--es token …`) and every request must carry it, which keeps other
  programs on the PC away from the forwarded port.
- **Started only by adb.** The service is exported only to holders of `DUMP`,
  which the adb shell has and ordinary apps can't get.
- **Leaves nothing behind.** It writes no files, has backups turned off, stops
  itself after ten quiet minutes, and Bench uninstalls it when it is done.

The protocol is described at the top of `Server.kt` and of
`apps/phone-transfer/core/src/helper.rs`, Bench's side.

## Building

Needs a JDK (17 or 21) and the Android SDK (`platforms;android-34`,
`build-tools;34.0.0`):

```bash
ANDROID_HOME=$HOME/Android/Sdk ./scripts/build-apk.sh
```

That builds the release app with R8 and copies it to
`apps/phone-transfer/helper/phone-helper.apk`. It is signed with the build
machine's debug key: the helper only lives on a phone for a minute, and Bench
removes any older copy before installing, so the key does not matter.

## Trying it on a phone or emulator

`apps/phone-transfer/core/examples/helper_check.rs` installs the helper,
adds three made-up contacts and one made-up text message, copies them back,
and removes it. Use a test phone or an emulator, never a customer's:

```bash
cd apps/phone-transfer/core && cargo run --example helper_check -- <serial>
```

It has been run on an Android 7.0 emulator (contacts with photos and
non-English letters, text messages with the role handed over and back).
Newer Android versions and real phones are not yet verified.
