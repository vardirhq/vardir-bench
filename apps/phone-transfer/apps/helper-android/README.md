# Phone Transfer Helper (Android)

This is the on-device helper app that the desktop wizard installs to access user data (contacts/media/SMS) and provide device-side actions.

## Status

Scaffolded app with:
- Device diagnostics (model / Android version)
- “Show IMEI” shortcut (opens dialer with `*#06#`)
- Runtime permission requests for Contacts / Media / SMS
- Basic item counts (best-effort; some counts require permissions)
- “Copy diagnostics” to clipboard (JSON)

## Building

You can build it locally **without Android Studio** using the Android SDK command-line tools + Gradle.

### Android SDK setup (required)

Gradle needs an Android SDK path. Provide it via either:
- `ANDROID_HOME` env var, or
- `apps/helper-android/local.properties` with `sdk.dir=...` (recommended).

Example (Linux):

```bash
mkdir -p "$HOME/Android/Sdk"
cat > apps/helper-android/local.properties <<EOF
sdk.dir=$HOME/Android/Sdk
EOF
```

Then install the SDK packages (requires the Android SDK “cmdline-tools” / `sdkmanager`):

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"

sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-34" "build-tools;34.0.0"
```

### Version pinning (so builds are reproducible)

This project currently targets:
- JDK: **17 or 21** (recommended baseline; Fedora 43 commonly ships 21)
- Android Gradle Plugin: **8.5.2**
- Kotlin: **1.9.25**
- compileSdk / targetSdk: **34**
- minSdk: **26**

If you run into “works on my machine” issues, check these first.

### JDK note (your failure mode)

Newer JDKs can break older Gradle/AGP/Kotlin combinations.
For example, running Gradle with **Java 25** can fail while compiling Kotlin build scripts.

Use **JDK 17 or 21** for this repo unless you deliberately update Gradle + AGP + Kotlin together.

Also make sure you don’t have `org.gradle.java.home` pointing at Java 25 in `apps/helper-android/gradle.properties` (it will override `JAVA_HOME`).

### Option A: Use a Gradle wrapper (recommended)

The wrapper is the best way to make this build consistent across machines.
If `./gradlew` is not present yet, bootstrap it (needs internet) with:

```bash
cd apps/helper-android

# Fedora/RHEL: install JDK 17 (package names vary by distro version)
sudo dnf search openjdk | head
sudo dnf install -y java-17-openjdk-devel || sudo dnf install -y java-21-openjdk-devel || sudo dnf install -y java-latest-openjdk-devel

# Create wrapper scripts + gradle-wrapper.jar in this project:
JAVA_HOME=/usr/lib/jvm/java-21-openjdk bash ./scripts/bootstrap-wrapper.sh
```

Then you can build with:

```bash
cd apps/helper-android
JAVA_HOME=/usr/lib/jvm/java-21-openjdk ./gradlew :app:assembleDebug
```

Or use the helper script:

```bash
bash apps/helper-android/scripts/build-debug-apk.sh
```

### Option B: Use system Gradle

Install:
- JDK 17
- Android SDK (command-line tools)
- Gradle 8.x compatible with the Android Gradle Plugin used by this project

Set env vars (example):

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
```

Accept licenses + install SDK packages:

```bash
sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-34" "build-tools;34.0.0"
```

Build:

```bash
cd apps/helper-android
JAVA_HOME=/usr/lib/jvm/java-21-openjdk gradle :app:assembleDebug
```

### Install on a device (USB debug)

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## Desktop dev (uses the helper APK)

Once the APK is built, start the desktop app with `PHONE_TRANSFER_HELPER_APK` set:

```bash
bash apps/desktop/scripts/dev-with-helper.sh
```


### Avoid `sudo`

Don’t run Gradle with `sudo`. It writes caches into `/root/.gradle`, can create permission problems, and makes builds non-reproducible.

### Troubleshooting: it still says `25.0.1`

That means Gradle is still running on Java 25 (usually because `JAVA_HOME` wasn’t set when you ran `./gradlew`).

```bash
cd apps/helper-android
JAVA_HOME=/usr/lib/jvm/java-21-openjdk ./gradlew --stop || true
JAVA_HOME=/usr/lib/jvm/java-21-openjdk ./gradlew -version
JAVA_HOME=/usr/lib/jvm/java-21-openjdk ./gradlew :app:assembleDebug
```
