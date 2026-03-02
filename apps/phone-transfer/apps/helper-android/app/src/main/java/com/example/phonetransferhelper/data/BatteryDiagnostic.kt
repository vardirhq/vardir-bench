package dev.madsens.phonetransfer.helper.data

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import org.json.JSONObject
import java.io.File

data class BatteryDiagnosticStatus(
  val active: Boolean,
  val phase: String,
  val usbConnected: Boolean,
  val targetDropPct: Int,
  val startBatteryPct: Int?,
  val currentBatteryPct: Int?,
  val endBatteryPct: Int?,
  val dropPct: Int,
  val disconnectedObserved: Boolean,
  val startedAtMs: Long?,
  val completedAtMs: Long?,
  val instruction: String,
  val startChargeCounterUah: Int?,
  val currentChargeCounterUah: Int?,
  val endChargeCounterUah: Int?,
  val deltaChargeUah: Int?,
  val designCapacityMah: Double?,
  val estimatedFullChargeMah: Double?,
  val estimatedHealthPct: Double?,
  val healthConfidence: String?,
  val vendorDesignCapacityMah: Double?,
  val vendorFullChargeMah: Double?,
  val vendorHealthPct: Double?,
  val cycleCount: Int?,
  val vendorHealthText: String?,
  val healthMethod: String?
)

object BatteryDiagnostic {
  private val lock = Any()
  private const val DEFAULT_TARGET_DROP = 5

  fun start(context: Context, targetDropPct: Int = DEFAULT_TARGET_DROP): BatteryDiagnosticStatus {
    synchronized(lock) {
      val current = currentBatteryPct(context)
      val chargeCounter = currentChargeCounterUah(context)
      val vendorMeta = resolveVendorBatteryMeta()
      val designCapacityMah = vendorMeta.designCapacityMah ?: resolveDesignCapacityMah(context)
      val now = System.currentTimeMillis()
      val target = targetDropPct.coerceIn(1, 40)
      val connected = isUsbConnected(context)
      val root = JSONObject().apply {
        put("active", true)
        put("phase", if (connected) "await_disconnect" else "draining")
        put("targetDropPct", target)
        put("startBatteryPct", current ?: JSONObject.NULL)
        put("endBatteryPct", JSONObject.NULL)
        put("dropPct", 0)
        put("disconnectedObserved", !connected)
        put("startedAtMs", now)
        put("completedAtMs", JSONObject.NULL)
        put("startChargeCounterUah", chargeCounter ?: JSONObject.NULL)
        put("currentChargeCounterUah", chargeCounter ?: JSONObject.NULL)
        put("endChargeCounterUah", JSONObject.NULL)
        put("designCapacityMah", designCapacityMah ?: JSONObject.NULL)
      }
      writeState(context, root)
      return toStatus(context, root, current, connected)
    }
  }

  fun reset(context: Context): BatteryDiagnosticStatus {
    synchronized(lock) {
      val connected = isUsbConnected(context)
      val current = currentBatteryPct(context)
      val root = defaultStateJson()
      writeState(context, root)
      return toStatus(context, root, current, connected)
    }
  }

  fun tick(context: Context): BatteryDiagnosticStatus {
    synchronized(lock) {
      val root = readState(context)
      val current = currentBatteryPct(context)
      val chargeCounter = currentChargeCounterUah(context)
      val connected = isUsbConnected(context)
      val active = root.optBoolean("active", false)
      var dirty = false
      if (chargeCounter != null && chargeCounter > 0 && root.optInt("currentChargeCounterUah", -1) != chargeCounter) {
        root.put("currentChargeCounterUah", chargeCounter)
        dirty = true
      }
      if (root.isNull("designCapacityMah")) {
        val designCapacityMah = resolveDesignCapacityMah(context)
        if (designCapacityMah != null) {
          root.put("designCapacityMah", designCapacityMah)
          dirty = true
        }
      }
      if (active) {
        var phase = root.optString("phase", "idle")
        val target = root.optInt("targetDropPct", DEFAULT_TARGET_DROP).coerceIn(1, 40)
        val start = if (root.isNull("startBatteryPct")) null else root.optInt("startBatteryPct")
        var drop = root.optInt("dropPct", 0)

        if (phase == "await_disconnect" && !connected) {
          phase = "draining"
          root.put("phase", phase)
          root.put("disconnectedObserved", true)
          dirty = true
        }

        if (phase == "draining" && start != null && current != null) {
          drop = (start - current).coerceAtLeast(0)
          if (drop != root.optInt("dropPct", -1)) {
            root.put("dropPct", drop)
            dirty = true
          }
          if (drop >= target) {
            root.put("active", false)
            root.put("phase", "completed")
            root.put("endBatteryPct", current)
            root.put("completedAtMs", System.currentTimeMillis())
            root.put("endChargeCounterUah", chargeCounter ?: JSONObject.NULL)
            dirty = true
          }
        }
      }
      if (dirty) writeState(context, root)

      return toStatus(context, root, current, connected)
    }
  }

  private fun toStatus(context: Context, root: JSONObject, current: Int?, connected: Boolean): BatteryDiagnosticStatus {
    val active = root.optBoolean("active", false)
    val phase = root.optString("phase", "idle")
    val target = root.optInt("targetDropPct", DEFAULT_TARGET_DROP).coerceIn(1, 40)
    val start = if (root.isNull("startBatteryPct")) null else root.optInt("startBatteryPct")
    val end = if (root.isNull("endBatteryPct")) null else root.optInt("endBatteryPct")
    val drop = root.optInt("dropPct", if (start != null && current != null) (start - current).coerceAtLeast(0) else 0)
    val disconnectedObserved = root.optBoolean("disconnectedObserved", false)
    val startedAtMs = if (root.isNull("startedAtMs")) null else root.optLong("startedAtMs")
    val completedAtMs = if (root.isNull("completedAtMs")) null else root.optLong("completedAtMs")
    val startChargeCounterUah = if (root.isNull("startChargeCounterUah")) null else root.optInt("startChargeCounterUah")
    val currentChargeCounterUah = if (root.isNull("currentChargeCounterUah")) null else root.optInt("currentChargeCounterUah")
    val endChargeCounterUah = if (root.isNull("endChargeCounterUah")) null else root.optInt("endChargeCounterUah")
    val deltaChargeUah = if (startChargeCounterUah != null && currentChargeCounterUah != null) {
      (startChargeCounterUah - currentChargeCounterUah).coerceAtLeast(0)
    } else {
      null
    }
    val vendorMeta = resolveVendorBatteryMeta()
    val designCapacityMah = vendorMeta.designCapacityMah
      ?: if (root.isNull("designCapacityMah")) null else root.optDouble("designCapacityMah")
    val vendorFullChargeMah = vendorMeta.fullChargeMah
    val vendorHealthPct = if (vendorFullChargeMah != null && designCapacityMah != null && designCapacityMah > 0.0) {
      (vendorFullChargeMah / designCapacityMah) * 100.0
    } else {
      null
    }
    val socDeltaPct = if (start != null && current != null) (start - current).coerceAtLeast(0) else drop
    val estimatedFullChargeMah = if (deltaChargeUah != null && socDeltaPct >= 1) {
      val deltaMah = deltaChargeUah.toDouble() / 1000.0
      (deltaMah * 100.0) / socDeltaPct.toDouble()
    } else {
      null
    }
    val estimatedHealthPct = if (estimatedFullChargeMah != null && designCapacityMah != null && designCapacityMah > 0.0) {
      (estimatedFullChargeMah / designCapacityMah) * 100.0
    } else {
      null
    }
    val healthConfidence = when {
      estimatedHealthPct == null -> null
      socDeltaPct >= 8 -> "high"
      socDeltaPct >= 5 -> "medium"
      else -> "low"
    }
    val healthMethod = when {
      vendorHealthPct != null -> "vendor_fcc_over_design"
      estimatedHealthPct != null -> "empirical_discharge"
      else -> null
    }

    val instruction = when {
      phase == "await_disconnect" -> "Disconnect USB cable to begin battery drain test."
      phase == "draining" -> "Battery test running. Keep phone active until drop reaches ${target}%."
      phase == "completed" && connected -> "Battery test complete. Desktop can fetch report now."
      phase == "completed" -> "Battery test complete. Reconnect USB cable to fetch report."
      active -> "Battery test running."
      else -> "Idle. Start battery diagnostic from desktop."
    }

    return BatteryDiagnosticStatus(
      active = active,
      phase = phase,
      usbConnected = connected,
      targetDropPct = target,
      startBatteryPct = start,
      currentBatteryPct = current,
      endBatteryPct = end,
      dropPct = drop,
      disconnectedObserved = disconnectedObserved,
      startedAtMs = startedAtMs,
      completedAtMs = completedAtMs,
      instruction = instruction,
      startChargeCounterUah = startChargeCounterUah,
      currentChargeCounterUah = currentChargeCounterUah,
      endChargeCounterUah = endChargeCounterUah,
      deltaChargeUah = deltaChargeUah,
      designCapacityMah = designCapacityMah,
      estimatedFullChargeMah = estimatedFullChargeMah,
      estimatedHealthPct = estimatedHealthPct,
      healthConfidence = healthConfidence,
      vendorDesignCapacityMah = vendorMeta.designCapacityMah,
      vendorFullChargeMah = vendorFullChargeMah,
      vendorHealthPct = vendorHealthPct,
      cycleCount = vendorMeta.cycleCount,
      vendorHealthText = vendorMeta.healthText,
      healthMethod = healthMethod
    )
  }

  private fun stateFile(context: Context): File {
    val dir = File(context.filesDir, "diagnostics")
    dir.mkdirs()
    return File(dir, "battery.json")
  }

  private fun readState(context: Context): JSONObject {
    val f = stateFile(context)
    if (!f.exists()) return defaultStateJson()
    return try {
      JSONObject(f.readText(Charsets.UTF_8))
    } catch (_: Throwable) {
      defaultStateJson()
    }
  }

  private fun writeState(context: Context, root: JSONObject) {
    stateFile(context).writeText(root.toString(2), Charsets.UTF_8)
  }

  private fun defaultStateJson(): JSONObject {
    return JSONObject()
      .put("active", false)
      .put("phase", "idle")
      .put("targetDropPct", DEFAULT_TARGET_DROP)
      .put("startBatteryPct", JSONObject.NULL)
      .put("endBatteryPct", JSONObject.NULL)
      .put("dropPct", 0)
      .put("disconnectedObserved", false)
      .put("startedAtMs", JSONObject.NULL)
      .put("completedAtMs", JSONObject.NULL)
      .put("startChargeCounterUah", JSONObject.NULL)
      .put("currentChargeCounterUah", JSONObject.NULL)
      .put("endChargeCounterUah", JSONObject.NULL)
      .put("designCapacityMah", JSONObject.NULL)
  }

  private fun currentBatteryPct(context: Context): Int? {
    val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return null
    val level = intent.getIntExtra("level", -1)
    val scale = intent.getIntExtra("scale", -1)
    if (level < 0 || scale <= 0) return null
    return ((level * 100f) / scale).toInt().coerceIn(0, 100)
  }

  private fun isUsbConnected(context: Context): Boolean {
    val usbIntent = context.registerReceiver(null, IntentFilter("android.hardware.usb.action.USB_STATE"))
    val usbByState = if (usbIntent?.hasExtra("connected") == true) {
      usbIntent.getBooleanExtra("connected", false)
    } else {
      false
    }

    val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val plugged = batteryIntent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
    val wiredByBattery =
      (plugged and BatteryManager.BATTERY_PLUGGED_USB) != 0 ||
        (plugged and BatteryManager.BATTERY_PLUGGED_AC) != 0 ||
        (plugged and BatteryManager.BATTERY_PLUGGED_DOCK) != 0

    // Use a combined signal; OEMs can report one source unreliably.
    return usbByState || wiredByBattery
  }

  private fun currentChargeCounterUah(context: Context): Int? {
    val bm = context.getSystemService(BatteryManager::class.java) ?: return null
    val value = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
    if (value == Int.MIN_VALUE || value <= 0) return null
    return value
  }

  private fun resolveDesignCapacityMah(context: Context): Double? {
    val chargeDesignCandidates = listOf(
      "/sys/class/power_supply/battery/charge_full_design",
      "/sys/class/power_supply/battery/charge_full_design_uah",
      "/sys/class/power_supply/battery/charge_design_capacity"
    )
    for (path in chargeDesignCandidates) {
      val raw = readLongFromFile(path) ?: continue
      val asMah = normalizeToMah(raw, path) ?: continue
      if (asMah in 300.0..10000.0) return asMah
    }
    val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val chargeCounterUah = batteryIntent?.getIntExtra("charge_counter", Int.MIN_VALUE)
    if (chargeCounterUah != null && chargeCounterUah != Int.MIN_VALUE && chargeCounterUah > 0) {
      val currentPct = currentBatteryPct(context)
      if (currentPct != null && currentPct >= 15) {
        val estMah = (chargeCounterUah.toDouble() / 1000.0) / (currentPct.toDouble() / 100.0)
        if (estMah in 300.0..10000.0) return estMah
      }
    }
    return null
  }

  private fun resolveVendorBatteryMeta(): VendorBatteryMeta {
    val designCandidates = listOf(
      "/sys/class/power_supply/battery/charge_full_design",
      "/sys/class/power_supply/battery/charge_full_design_uah",
      "/sys/class/power_supply/battery/charge_design_capacity"
    )
    val fullCandidates = listOf(
      "/sys/class/power_supply/battery/charge_full",
      "/sys/class/power_supply/battery/charge_full_uah",
      "/sys/class/power_supply/battery/fg_fullcapnom",
      "/sys/class/power_supply/battery/batt_full_capacity"
    )
    val designMah = designCandidates.asSequence().mapNotNull { p -> readLongFromFile(p)?.let { normalizeToMah(it, p) } }.firstOrNull { it in 300.0..10000.0 }
    val fullMah = fullCandidates.asSequence().mapNotNull { p -> readLongFromFile(p)?.let { normalizeToMah(it, p) } }.firstOrNull { it in 300.0..10000.0 }
    val cycleCount = listOf(
      "/sys/class/power_supply/battery/cycle_count",
      "/sys/class/power_supply/battery/battery_cycle_count"
    ).asSequence().mapNotNull { p -> readLongFromFile(p)?.toInt() }.firstOrNull { it >= 0 }
    val healthText = listOf(
      "/sys/class/power_supply/battery/health",
      "/sys/class/power_supply/battery/battery_health"
    ).asSequence().mapNotNull { readTextFromFile(it) }.firstOrNull()
    return VendorBatteryMeta(
      designCapacityMah = designMah,
      fullChargeMah = fullMah,
      cycleCount = cycleCount,
      healthText = healthText
    )
  }

  private fun readLongFromFile(path: String): Long? {
    return try {
      val f = File(path)
      if (!f.exists() || !f.canRead()) return null
      val token = f.readText(Charsets.UTF_8).trim().split(Regex("\\s+")).firstOrNull() ?: return null
      token.toLongOrNull()
    } catch (_: Throwable) {
      null
    }
  }

  private fun readTextFromFile(path: String): String? {
    return try {
      val f = File(path)
      if (!f.exists() || !f.canRead()) return null
      val text = f.readText(Charsets.UTF_8).trim()
      if (text.isEmpty()) null else text
    } catch (_: Throwable) {
      null
    }
  }

  private fun normalizeToMah(raw: Long, path: String): Double? {
    if (raw <= 0) return null
    val lower = path.lowercase()
    return when {
      lower.contains("uah") || lower.contains("charge_") -> {
        if (raw >= 20_000L) raw.toDouble() / 1000.0 else raw.toDouble()
      }
      lower.contains("mah") || lower.contains("capacity") || lower.contains("fullcap") -> raw.toDouble()
      else -> null
    }
  }
}
  private data class VendorBatteryMeta(
    val designCapacityMah: Double?,
    val fullChargeMah: Double?,
    val cycleCount: Int?,
    val healthText: String?
  )
