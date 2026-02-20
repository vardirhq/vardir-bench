# Bundling ADB (Linux)

End users shouldn’t need to install Android Platform Tools system-wide. For Linux-only builds, the easiest approach is to **bundle an `adb` binary with the app**, and let the Rust side execute it.

This repo’s Tauri backend will look for `adb` in these locations (in order):

1. `PHONE_TRANSFER_ADB` env var (absolute path)
2. Bundled resources (Tauri `resource_dir`): `adb`, `platform-tools/adb`, or `bin/adb`
3. Next to the running executable: `./adb`
4. `adb` on `PATH`

If a bundled `adb` is found but not executable (common in some packaging setups), the app copies it to the app’s local data dir and `chmod +x`’s the copy before running it.

## How to bundle (one simple option)

- Put the Linux `adb` binary at `apps/desktop/src-tauri/bin/adb`
- Configure Tauri to ship it as a resource (see Tauri v2 docs for `bundle.resources`).

For example, add something like this under the `bundle` section in `apps/desktop/src-tauri/tauri.conf.json`:

```json
{
  "bundle": {
    "resources": ["bin/adb"]
  }
}
```

Then ensure `bin/adb` is present during `tauri build` in CI.

## Notes

- You are responsible for complying with the Android Platform Tools license/notice requirements when redistributing `adb`.
- If you want to avoid committing binaries to git, generate/download `bin/adb` during CI and keep `apps/desktop/src-tauri/bin/` gitignored.

