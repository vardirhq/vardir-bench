package dev.madsens.phonetransfer.helper.data

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import org.json.JSONObject
import java.io.File

data class ChargingDiagnosticStatus(
  val active: Boolean,
  val phase: String,
  val holdSeconds: Int,
  val remainingSeconds: Int,
  val powerSource: String,
  val startedAtMs: Long?,
  val wallConnectedAtMs: Long?,
  val wallCompletedAtMs: Long?,
  val completedAtMs: Long?,
  val pcCurrentMa: Int?,
  val wallCurrentMa: Int?,
  val deltaMa: Int?,
  val improvementPct: Int?,
  val verdict: String?,
  val wallSampleCount: Int?,
  val wallCurrentAvgMa: Int?,
  val wallCurrentMinMa: Int?,
  val wallCurrentMaxMa: Int?,
  val wallCurrentStdDevMa: Int?,
  val wallDropEvents: Int?,
  val stabilityScore: String?,
  val tempStartC: Double?,
  val tempEndC: Double?,
  val tempDeltaC: Double?,
  val thermalStatus: String?,
  val thermalThrottleLikely: Boolean?,
  val estimatedGainPctPer10Min: Double?,
  val instruction: String
)

object ChargingDiagnostic {
  private val lock = Any()
  private const val DEFAULT_HOLD_SECONDS = 60

  fun start(context: Context, holdSeconds: Int = DEFAULT_HOLD_SECONDS): ChargingDiagnosticStatus {
    synchronized(lock) {
      val now = System.currentTimeMillis()
      val hold = holdSeconds.coerceIn(20, 300)
      val root = JSONObject()
        .put("active", true)
        .put("phase", "await_unplug_computer")
        .put("holdSeconds", hold)
        .put("startedAtMs", now)
        .put("wallConnectedAtMs", JSONObject.NULL)
        .put("wallCompletedAtMs", JSONObject.NULL)
        .put("completedAtMs", JSONObject.NULL)
        .put("pcCurrentMa", currentNowMa(context))
        .put("wallCurrentMa", JSONObject.NULL)
        .put("deltaMa", JSONObject.NULL)
        .put("improvementPct", JSONObject.NULL)
        .put("verdict", JSONObject.NULL)
        .put("wallSampleCount", JSONObject.NULL)
        .put("wallCurrentSumMa", JSONObject.NULL)
        .put("wallCurrentSumSqMa", JSONObject.NULL)
        .put("wallCurrentMinMa", JSONObject.NULL)
        .put("wallCurrentMaxMa", JSONObject.NULL)
        .put("wallCurrentAvgMa", JSONObject.NULL)
        .put("wallCurrentStdDevMa", JSONObject.NULL)
        .put("wallDropEvents", JSONObject.NULL)
        .put("wallCurrentLastMa", JSONObject.NULL)
        .put("wallCurrentFirstHalfSumMa", JSONObject.NULL)
        .put("wallCurrentFirstHalfCount", JSONObject.NULL)
        .put("wallCurrentSecondHalfSumMa", JSONObject.NULL)
        .put("wallCurrentSecondHalfCount", JSONObject.NULL)
        .put("stabilityScore", JSONObject.NULL)
        .put("tempStartC", currentTempC(context) ?: JSONObject.NULL)
        .put("tempEndC", JSONObject.NULL)
        .put("tempDeltaC", JSONObject.NULL)
        .put("thermalStatus", JSONObject.NULL)
        .put("thermalThrottleLikely", JSONObject.NULL)
        .put("wallStartChargeCounterUah", JSONObject.NULL)
        .put("wallEndChargeCounterUah", JSONObject.NULL)
        .put("estimatedGainPctPer10Min", JSONObject.NULL)
      writeState(context, root)
      return toStatus(root, powerSource(context), now)
    }
  }

  fun reset(context: Context): ChargingDiagnosticStatus {
    synchronized(lock) {
      val root = defaultStateJson()
      writeState(context, root)
      return toStatus(root, powerSource(context), System.currentTimeMillis())
    }
  }

  fun tick(context: Context, desktopConnected: Boolean = false): ChargingDiagnosticStatus {
    synchronized(lock) {
      val root = readState(context)
      val now = System.currentTimeMillis()
      val source = powerSource(context)
      var phase = root.optString("phase", "idle")
      val holdSeconds = root.optInt("holdSeconds", DEFAULT_HOLD_SECONDS).coerceIn(20, 300)
      val active = root.optBoolean("active", false)
      var dirty = false

      if (active) {
        if (phase == "await_unplug_computer" && source == "usb" && root.isNull("pcCurrentMa")) {
          val sampled = currentNowMa(context)
          if (sampled != null) {
            root.put("pcCurrentMa", sampled)
            dirty = true
          }
        }

        if (phase == "await_unplug_computer") {
          if (source == "none") {
            phase = "await_wall_charger"
            root.put("phase", phase)
            dirty = true
          } else if ((source == "ac" || source == "wireless" || source == "dock") && !desktopConnected) {
            // Some devices may jump directly from USB to wall source between ticks.
            phase = "wall_charging_countdown"
            root.put("phase", phase)
            root.put("wallConnectedAtMs", now)
            dirty = true
          }
        }

        if (phase == "await_wall_charger") {
          if ((source == "ac" || source == "wireless" || source == "dock") && !desktopConnected) {
            phase = "wall_charging_countdown"
            root.put("phase", phase)
            root.put("wallConnectedAtMs", now)
            root.put("wallStartChargeCounterUah", chargeCounterUah(context) ?: JSONObject.NULL)
            root.put("tempStartC", currentTempC(context) ?: JSONObject.NULL)
            root.put("wallSampleCount", 0)
            root.put("wallCurrentSumMa", 0.0)
            root.put("wallCurrentSumSqMa", 0.0)
            root.put("wallCurrentMinMa", JSONObject.NULL)
            root.put("wallCurrentMaxMa", JSONObject.NULL)
            root.put("wallCurrentAvgMa", JSONObject.NULL)
            root.put("wallCurrentStdDevMa", JSONObject.NULL)
            root.put("wallDropEvents", 0)
            root.put("wallCurrentLastMa", JSONObject.NULL)
            root.put("wallCurrentFirstHalfSumMa", 0.0)
            root.put("wallCurrentFirstHalfCount", 0)
            root.put("wallCurrentSecondHalfSumMa", 0.0)
            root.put("wallCurrentSecondHalfCount", 0)
            dirty = true
          }
        }

        if (phase == "wall_charging_countdown") {
          val wallConnectedAt = if (root.isNull("wallConnectedAtMs")) now else root.optLong("wallConnectedAtMs")
          val elapsedSec = ((now - wallConnectedAt).coerceAtLeast(0L) / 1000L).toInt()
          val current = currentNowMa(context)
          val temp = currentTempC(context)
          if (temp != null) root.put("tempEndC", temp)
          if (current != null) {
            val count = if (root.isNull("wallSampleCount")) 0 else root.optInt("wallSampleCount")
            val sum = if (root.isNull("wallCurrentSumMa")) 0.0 else root.optDouble("wallCurrentSumMa")
            val sumSq = if (root.isNull("wallCurrentSumSqMa")) 0.0 else root.optDouble("wallCurrentSumSqMa")
            val min = if (root.isNull("wallCurrentMinMa")) current else root.optInt("wallCurrentMinMa").coerceAtMost(current)
            val max = if (root.isNull("wallCurrentMaxMa")) current else root.optInt("wallCurrentMaxMa").coerceAtLeast(current)
            val prev = if (root.isNull("wallCurrentLastMa")) null else root.optInt("wallCurrentLastMa")
            val drops = if (root.isNull("wallDropEvents")) 0 else root.optInt("wallDropEvents")
            val nextDrops = if (prev != null && prev >= 300 && current < (prev * 0.7).toInt()) drops + 1 else drops
            val nextCount = count + 1
            root.put("wallSampleCount", nextCount)
            root.put("wallCurrentSumMa", sum + current.toDouble())
            root.put("wallCurrentSumSqMa", sumSq + (current.toDouble() * current.toDouble()))
            root.put("wallCurrentMinMa", min)
            root.put("wallCurrentMaxMa", max)
            root.put("wallCurrentLastMa", current)
            root.put("wallDropEvents", nextDrops)
            if (elapsedSec <= holdSeconds / 2) {
              val h1Sum = if (root.isNull("wallCurrentFirstHalfSumMa")) 0.0 else root.optDouble("wallCurrentFirstHalfSumMa")
              val h1Count = if (root.isNull("wallCurrentFirstHalfCount")) 0 else root.optInt("wallCurrentFirstHalfCount")
              root.put("wallCurrentFirstHalfSumMa", h1Sum + current.toDouble())
              root.put("wallCurrentFirstHalfCount", h1Count + 1)
            } else {
              val h2Sum = if (root.isNull("wallCurrentSecondHalfSumMa")) 0.0 else root.optDouble("wallCurrentSecondHalfSumMa")
              val h2Count = if (root.isNull("wallCurrentSecondHalfCount")) 0 else root.optInt("wallCurrentSecondHalfCount")
              root.put("wallCurrentSecondHalfSumMa", h2Sum + current.toDouble())
              root.put("wallCurrentSecondHalfCount", h2Count + 1)
            }
            dirty = true
          }
          if (desktopConnected || !(source == "ac" || source == "wireless" || source == "dock")) {
            phase = "await_wall_charger"
            root.put("phase", phase)
            root.put("wallConnectedAtMs", JSONObject.NULL)
            dirty = true
          } else if (elapsedSec >= holdSeconds) {
            phase = "await_unplug_wall"
            root.put("phase", phase)
            root.put("wallCompletedAtMs", now)
            root.put("wallCurrentMa", currentNowMa(context) ?: JSONObject.NULL)
            root.put("wallEndChargeCounterUah", chargeCounterUah(context) ?: JSONObject.NULL)
            dirty = true
          }
        }

        if (phase == "await_unplug_wall") {
          if (source == "none") {
            phase = "await_reconnect_computer"
            root.put("phase", phase)
            dirty = true
          } else if (source == "usb" || desktopConnected) {
            complete(context, root, now)
            dirty = true
          }
        }

        if (phase == "await_reconnect_computer" && (source == "usb" || desktopConnected)) {
          complete(context, root, now)
          dirty = true
        }
      }

      if (dirty) writeState(context, root)
      return toStatus(root, source, now)
    }
  }

  private fun complete(context: Context, root: JSONObject, now: Long) {
    root.put("active", false)
    root.put("phase", "completed")
    root.put("completedAtMs", now)
    val pc = if (root.isNull("pcCurrentMa")) null else root.optInt("pcCurrentMa")
    val wall = if (root.isNull("wallCurrentMa")) null else root.optInt("wallCurrentMa")
    root.put("wallCurrentMa", wall ?: JSONObject.NULL)
    if (pc != null && wall != null) {
      val delta = wall - pc
      val improvement = if (pc > 0) ((delta.toDouble() / pc.toDouble()) * 100.0).toInt() else 0
      val verdict = when {
        wall >= 900 && delta >= 250 -> "pass"
        wall >= 500 && delta >= 100 -> "warn"
        else -> "fail"
      }
      root.put("deltaMa", delta)
      root.put("improvementPct", improvement)
      root.put("verdict", verdict)
    } else {
      root.put("deltaMa", JSONObject.NULL)
      root.put("improvementPct", JSONObject.NULL)
      root.put("verdict", "unknown")
    }

    val count = if (root.isNull("wallSampleCount")) 0 else root.optInt("wallSampleCount")
    if (count > 0) {
      val sum = if (root.isNull("wallCurrentSumMa")) 0.0 else root.optDouble("wallCurrentSumMa")
      val sumSq = if (root.isNull("wallCurrentSumSqMa")) 0.0 else root.optDouble("wallCurrentSumSqMa")
      val avg = sum / count.toDouble()
      val variance = (sumSq / count.toDouble()) - (avg * avg)
      val stddev = kotlin.math.sqrt(variance.coerceAtLeast(0.0))
      root.put("wallCurrentAvgMa", avg.toInt())
      root.put("wallCurrentStdDevMa", stddev.toInt())
      val drops = if (root.isNull("wallDropEvents")) 0 else root.optInt("wallDropEvents")
      val cv = if (avg > 0.0) (stddev / avg) else 0.0
      val stability = when {
        count < 6 -> "unknown"
        drops == 0 && cv <= 0.18 -> "pass"
        drops <= 2 && cv <= 0.35 -> "warn"
        else -> "fail"
      }
      root.put("stabilityScore", stability)

      val h1Count = if (root.isNull("wallCurrentFirstHalfCount")) 0 else root.optInt("wallCurrentFirstHalfCount")
      val h2Count = if (root.isNull("wallCurrentSecondHalfCount")) 0 else root.optInt("wallCurrentSecondHalfCount")
      val h1Avg = if (h1Count > 0) root.optDouble("wallCurrentFirstHalfSumMa") / h1Count.toDouble() else 0.0
      val h2Avg = if (h2Count > 0) root.optDouble("wallCurrentSecondHalfSumMa") / h2Count.toDouble() else 0.0
      val tempStart = if (root.isNull("tempStartC")) null else root.optDouble("tempStartC")
      val tempEnd = currentTempC(context) ?: if (root.isNull("tempEndC")) null else root.optDouble("tempEndC")
      if (tempEnd != null) root.put("tempEndC", tempEnd)
      if (tempStart != null && tempEnd != null) {
        val deltaC = tempEnd - tempStart
        root.put("tempDeltaC", deltaC)
        val thermal = when {
          tempEnd >= 45.0 || deltaC >= 8.0 -> "fail"
          tempEnd >= 42.0 || deltaC >= 5.0 -> "warn"
          else -> "pass"
        }
        root.put("thermalStatus", thermal)
        val throttled = h1Avg > 0.0 && h2Avg > 0.0 && h2Avg < (h1Avg * 0.75) && deltaC >= 3.0
        root.put("thermalThrottleLikely", throttled)
      } else {
        root.put("tempDeltaC", JSONObject.NULL)
        root.put("thermalStatus", "unknown")
        root.put("thermalThrottleLikely", JSONObject.NULL)
      }

      val fullMah = resolveFullChargeMah()
      if (fullMah != null && fullMah > 0.0) {
        val gainPctPer10Min = (avg / fullMah) * (10.0 / 60.0) * 100.0
        root.put("estimatedGainPctPer10Min", gainPctPer10Min)
      } else {
        root.put("estimatedGainPctPer10Min", JSONObject.NULL)
      }
    } else {
      root.put("wallCurrentAvgMa", JSONObject.NULL)
      root.put("wallCurrentStdDevMa", JSONObject.NULL)
      root.put("stabilityScore", "unknown")
      root.put("thermalStatus", "unknown")
      root.put("thermalThrottleLikely", JSONObject.NULL)
      root.put("estimatedGainPctPer10Min", JSONObject.NULL)
    }
  }

  private fun toStatus(root: JSONObject, source: String, now: Long): ChargingDiagnosticStatus {
    val phase = root.optString("phase", "idle")
    val active = root.optBoolean("active", false)
    val holdSeconds = root.optInt("holdSeconds", DEFAULT_HOLD_SECONDS).coerceIn(20, 300)
    val wallConnectedAt = if (root.isNull("wallConnectedAtMs")) null else root.optLong("wallConnectedAtMs")
    val remainingSeconds = when (phase) {
      "wall_charging_countdown" -> {
        val elapsed = if (wallConnectedAt != null) ((now - wallConnectedAt).coerceAtLeast(0L) / 1000L).toInt() else 0
        (holdSeconds - elapsed).coerceAtLeast(0)
      }
      else -> 0
    }
    val instruction = when (phase) {
      "await_unplug_computer" -> "Unplug the phone from this computer."
      "await_wall_charger" -> "Connect the phone to a wall charger."
      "wall_charging_countdown" -> "Wall charging in progress. Keep charging for $remainingSeconds more second${if (remainingSeconds == 1) "" else "s"}."
      "await_unplug_wall" -> "Time complete. Unplug from the wall charger."
      "await_reconnect_computer" -> "Reconnect the phone to this computer."
      "completed" -> "Charging diagnostic complete. Review results on desktop."
      else -> "Idle. Start charging diagnostic from desktop."
    }
    return ChargingDiagnosticStatus(
      active = active,
      phase = phase,
      holdSeconds = holdSeconds,
      remainingSeconds = remainingSeconds,
      powerSource = source,
      startedAtMs = if (root.isNull("startedAtMs")) null else root.optLong("startedAtMs"),
      wallConnectedAtMs = wallConnectedAt,
      wallCompletedAtMs = if (root.isNull("wallCompletedAtMs")) null else root.optLong("wallCompletedAtMs"),
      completedAtMs = if (root.isNull("completedAtMs")) null else root.optLong("completedAtMs"),
      pcCurrentMa = if (root.isNull("pcCurrentMa")) null else root.optInt("pcCurrentMa"),
      wallCurrentMa = if (root.isNull("wallCurrentMa")) null else root.optInt("wallCurrentMa"),
      deltaMa = if (root.isNull("deltaMa")) null else root.optInt("deltaMa"),
      improvementPct = if (root.isNull("improvementPct")) null else root.optInt("improvementPct"),
      verdict = if (root.isNull("verdict")) null else root.optString("verdict"),
      wallSampleCount = if (root.isNull("wallSampleCount")) null else root.optInt("wallSampleCount"),
      wallCurrentAvgMa = if (root.isNull("wallCurrentAvgMa")) null else root.optInt("wallCurrentAvgMa"),
      wallCurrentMinMa = if (root.isNull("wallCurrentMinMa")) null else root.optInt("wallCurrentMinMa"),
      wallCurrentMaxMa = if (root.isNull("wallCurrentMaxMa")) null else root.optInt("wallCurrentMaxMa"),
      wallCurrentStdDevMa = if (root.isNull("wallCurrentStdDevMa")) null else root.optInt("wallCurrentStdDevMa"),
      wallDropEvents = if (root.isNull("wallDropEvents")) null else root.optInt("wallDropEvents"),
      stabilityScore = if (root.isNull("stabilityScore")) null else root.optString("stabilityScore"),
      tempStartC = if (root.isNull("tempStartC")) null else root.optDouble("tempStartC"),
      tempEndC = if (root.isNull("tempEndC")) null else root.optDouble("tempEndC"),
      tempDeltaC = if (root.isNull("tempDeltaC")) null else root.optDouble("tempDeltaC"),
      thermalStatus = if (root.isNull("thermalStatus")) null else root.optString("thermalStatus"),
      thermalThrottleLikely = if (root.isNull("thermalThrottleLikely")) null else root.optBoolean("thermalThrottleLikely"),
      estimatedGainPctPer10Min = if (root.isNull("estimatedGainPctPer10Min")) null else root.optDouble("estimatedGainPctPer10Min"),
      instruction = instruction
    )
  }

  private fun powerSource(context: Context): String {
    val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val plugged = batteryIntent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
    return when {
      (plugged and BatteryManager.BATTERY_PLUGGED_USB) != 0 -> "usb"
      (plugged and BatteryManager.BATTERY_PLUGGED_AC) != 0 -> "ac"
      (plugged and BatteryManager.BATTERY_PLUGGED_WIRELESS) != 0 -> "wireless"
      (plugged and BatteryManager.BATTERY_PLUGGED_DOCK) != 0 -> "dock"
      else -> "none"
    }
  }

  private fun currentNowMa(context: Context): Int? {
    val bm = context.getSystemService(BatteryManager::class.java)
    val propUa = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW) ?: Int.MIN_VALUE
    if (propUa != Int.MIN_VALUE) {
      val ma = kotlin.math.abs(propUa).toDouble() / 1000.0
      if (ma in 10.0..10000.0) return ma.toInt()
    }

    val candidates = listOf(
      "/sys/class/power_supply/battery/current_now",
      "/sys/class/power_supply/battery/BatteryAverageCurrent",
      "/sys/class/power_supply/battery/current_avg"
    )
    for (path in candidates) {
      val raw = readLongFromFile(path) ?: continue
      val ma = kotlin.math.abs(raw).toDouble() / 1000.0
      if (ma in 10.0..10000.0) return ma.toInt()
    }
    return null
  }

  private fun currentTempC(context: Context): Double? {
    val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return null
    val raw = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
    if (raw == Int.MIN_VALUE) return null
    return raw.toDouble() / 10.0
  }

  private fun chargeCounterUah(context: Context): Int? {
    val bm = context.getSystemService(BatteryManager::class.java) ?: return null
    val value = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
    if (value == Int.MIN_VALUE || value <= 0) return null
    return value
  }

  private fun resolveFullChargeMah(): Double? {
    val candidates = listOf(
      "/sys/class/power_supply/battery/charge_full",
      "/sys/class/power_supply/battery/charge_full_uah",
      "/sys/class/power_supply/battery/fg_fullcapnom",
      "/sys/class/power_supply/battery/batt_full_capacity",
      "/sys/class/power_supply/battery/charge_full_design",
      "/sys/class/power_supply/battery/charge_full_design_uah",
      "/sys/class/power_supply/battery/charge_design_capacity"
    )
    for (path in candidates) {
      val raw = readLongFromFile(path) ?: continue
      val lower = path.lowercase()
      val mah = if (lower.contains("uah") || lower.contains("charge_")) {
        if (raw >= 20_000L) raw.toDouble() / 1000.0 else raw.toDouble()
      } else {
        raw.toDouble()
      }
      if (mah in 300.0..10000.0) return mah
    }
    return null
  }

  private fun stateFile(context: Context): File {
    val dir = File(context.filesDir, "diagnostics")
    dir.mkdirs()
    return File(dir, "charging.json")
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
      .put("holdSeconds", DEFAULT_HOLD_SECONDS)
      .put("startedAtMs", JSONObject.NULL)
      .put("wallConnectedAtMs", JSONObject.NULL)
      .put("wallCompletedAtMs", JSONObject.NULL)
      .put("completedAtMs", JSONObject.NULL)
      .put("pcCurrentMa", JSONObject.NULL)
      .put("wallCurrentMa", JSONObject.NULL)
      .put("deltaMa", JSONObject.NULL)
      .put("improvementPct", JSONObject.NULL)
      .put("verdict", JSONObject.NULL)
      .put("wallSampleCount", JSONObject.NULL)
      .put("wallCurrentSumMa", JSONObject.NULL)
      .put("wallCurrentSumSqMa", JSONObject.NULL)
      .put("wallCurrentMinMa", JSONObject.NULL)
      .put("wallCurrentMaxMa", JSONObject.NULL)
      .put("wallCurrentAvgMa", JSONObject.NULL)
      .put("wallCurrentStdDevMa", JSONObject.NULL)
      .put("wallDropEvents", JSONObject.NULL)
      .put("wallCurrentLastMa", JSONObject.NULL)
      .put("wallCurrentFirstHalfSumMa", JSONObject.NULL)
      .put("wallCurrentFirstHalfCount", JSONObject.NULL)
      .put("wallCurrentSecondHalfSumMa", JSONObject.NULL)
      .put("wallCurrentSecondHalfCount", JSONObject.NULL)
      .put("stabilityScore", JSONObject.NULL)
      .put("tempStartC", JSONObject.NULL)
      .put("tempEndC", JSONObject.NULL)
      .put("tempDeltaC", JSONObject.NULL)
      .put("thermalStatus", JSONObject.NULL)
      .put("thermalThrottleLikely", JSONObject.NULL)
      .put("wallStartChargeCounterUah", JSONObject.NULL)
      .put("wallEndChargeCounterUah", JSONObject.NULL)
      .put("estimatedGainPctPer10Min", JSONObject.NULL)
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
}
