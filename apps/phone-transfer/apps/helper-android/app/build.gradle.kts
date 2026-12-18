plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
}

android {
  namespace = "dev.madsens.phonetransfer.helper"
  compileSdk = 34

  defaultConfig {
    applicationId = "dev.madsens.phonetransfer.helper"
    minSdk = 24
    targetSdk = 34
    versionCode = 2
    versionName = "0.2.0"
  }

  buildTypes {
    release {
      isMinifyEnabled = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
      // The helper lives on a phone for a minute and is uninstalled again, so
      // any key will do; Bench removes an older copy before installing.
      signingConfig = signingConfigs.getByName("debug")
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  kotlinOptions {
    jvmTarget = "17"
  }
}
