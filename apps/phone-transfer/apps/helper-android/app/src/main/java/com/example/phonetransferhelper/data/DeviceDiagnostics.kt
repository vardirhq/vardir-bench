package dev.madsens.phonetransfer.helper.data

import android.os.Build

data class DeviceDiagnostics(
  val manufacturer: String,
  val brand: String,
  val model: String,
  val androidVersion: String,
  val sdkInt: Int
) {
  companion object {
    fun fromSystem(): DeviceDiagnostics {
      return DeviceDiagnostics(
        manufacturer = Build.MANUFACTURER ?: "—",
        brand = Build.BRAND ?: "—",
        model = Build.MODEL ?: "—",
        androidVersion = Build.VERSION.RELEASE ?: "—",
        sdkInt = Build.VERSION.SDK_INT
      )
    }
  }
}

