package dev.madsens.phonetransfer.helper

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import dev.madsens.phonetransfer.helper.data.DeviceDiagnostics
import dev.madsens.phonetransfer.helper.data.BatteryDiagnostic
import dev.madsens.phonetransfer.helper.data.ChargingDiagnostic
import dev.madsens.phonetransfer.helper.data.collectCounts
import dev.madsens.phonetransfer.helper.data.exportContactsToFile
import dev.madsens.phonetransfer.helper.data.exportSmsToFile
import dev.madsens.phonetransfer.helper.data.importContactsFromJson
import dev.madsens.phonetransfer.helper.data.importSmsFromJson
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import android.util.Log
import android.provider.Telephony

class LocalHttpServer(private val context: Context) {
  private val running = AtomicBoolean(false)
  private var thread: Thread? = null
  private var serverSocket: ServerSocket? = null
  private val lastDesktopSeenAtMs = AtomicLong(0)

  fun start() {
    if (running.getAndSet(true)) return
    thread = Thread(::runLoop, "helper-http").also { it.start() }
  }

  fun stop() {
    running.set(false)
    try { serverSocket?.close() } catch (_: Throwable) {}
    serverSocket = null
  }

  private fun runLoop() {
    try {
      val loopback = InetAddress.getByName("127.0.0.1")
      val ss = try {
        ServerSocket(HelperService.PORT, 50, loopback)
      } catch (t: Throwable) {
        Log.w(TAG, "Failed to bind loopback, falling back to all interfaces", t)
        ServerSocket(HelperService.PORT)
      }

      ss.use { server ->
        serverSocket = ss
        Log.i(TAG, "HTTP server listening on ${server.localSocketAddress}")
        while (running.get()) {
          val s = try { server.accept() } catch (_: Throwable) { break }
          handleClient(s)
        }
      }
    } catch (t: Throwable) {
      Log.e(TAG, "HTTP server failed to start/run", t)
    } finally {
      running.set(false)
    }
  }

  private fun handleClient(socket: Socket) {
    socket.use { s ->
      s.soTimeout = 3000
      Log.i(TAG, "Incoming connection from ${s.inetAddress.hostAddress}:${s.port}")
      val inputStream = s.getInputStream()
      val input = BufferedReader(InputStreamReader(inputStream))
      val requestLine = input.readLine() ?: return
      Log.i(TAG, "Request: $requestLine")
      var contentLength = 0
      // Read headers
      while (true) {
        val line = input.readLine() ?: break
        if (line.isEmpty()) break
        val idx = line.indexOf(':')
        if (idx > 0) {
          val key = line.substring(0, idx).trim().lowercase()
          val value = line.substring(idx + 1).trim()
          if (key == "content-length") {
            contentLength = value.toIntOrNull() ?: 0
          }
        }
      }

      val parts = requestLine.split(" ")
      val method = parts.getOrNull(0) ?: "GET"
      val path = parts.getOrNull(1) ?: "/"

      val bodyText = if (contentLength > 0) readBody(input, contentLength) else null
      val (status, body) = route(method, path, bodyText)
      writeJson(s.getOutputStream(), status, body)
    }
  }

  private fun readBody(input: BufferedReader, len: Int): String {
    val buf = CharArray(len)
    var off = 0
    while (off < len) {
      val n = input.read(buf, off, len - off)
      if (n <= 0) break
      off += n
    }
    return String(buf, 0, off)
  }

  private fun route(method: String, path: String, bodyText: String?): Pair<Int, JSONObject> {
    if (method == "GET") {
      return when (path) {
        "/v1/health" -> 200 to JSONObject().put("ok", true).put("version", "0.1.0").put("schemaVersion", HELPER_API_SCHEMA_VERSION)
        "/v1/session" -> {
          val last = lastDesktopSeenAtMs.get()
          val now = System.currentTimeMillis()
          val age = if (last > 0) now - last else -1L
          200 to JSONObject()
            .put("ok", true)
            .put("connected", isDesktopRecentlySeen())
            .put("lastDesktopSeenAtMs", if (last > 0) last else JSONObject.NULL)
            .put("ageMs", if (age >= 0) age else JSONObject.NULL)
        }
        "/v1/device-info" -> {
          val d = DeviceDiagnostics.fromSystem()
          200 to JSONObject().apply {
            put("ok", true)
            put("manufacturer", d.manufacturer)
            put("brand", d.brand)
            put("model", d.model)
            put("androidVersion", d.androidVersion)
            put("sdkInt", d.sdkInt)
          }
        }
        "/v1/permissions" -> {
          val readContacts = ContextCompat.checkSelfPermission(context, android.Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED
          val writeContacts = ContextCompat.checkSelfPermission(context, android.Manifest.permission.WRITE_CONTACTS) == PackageManager.PERMISSION_GRANTED
          val contacts = readContacts && writeContacts
          val sms = ContextCompat.checkSelfPermission(context, android.Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
          val mediaGranted = if (Build.VERSION.SDK_INT >= 33) {
            val img = ContextCompat.checkSelfPermission(context, android.Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
            val vid = ContextCompat.checkSelfPermission(context, android.Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
            val aud = ContextCompat.checkSelfPermission(context, android.Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED
            img && vid && aud
          } else {
            ContextCompat.checkSelfPermission(context, android.Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
          }

          val raw = JSONObject().apply {
            put("READ_CONTACTS", readContacts)
            put("WRITE_CONTACTS", writeContacts)
            put("READ_SMS", sms)
            put("PHOTOS_MEDIA", mediaGranted)
          }

          200 to JSONObject()
            .put("ok", true)
            .put("sdkInt", Build.VERSION.SDK_INT)
            .put(
              "wizard",
              JSONObject().apply {
                put("contacts", contacts)
                put("sms", sms)
                put("photos_media", mediaGranted)
              }
            )
            .put("raw", raw)
        }
        "/v1/counts" -> {
          val counts = collectCounts(context)
          200 to JSONObject()
            .put("ok", true)
            .put(
              "counts",
              JSONObject().apply {
                put("contacts", counts.contactsCount)
                put("photos", counts.imagesCount)
                put("videos", counts.videosCount)
                put("music", counts.audioCount)
                put("sms", counts.smsCount)
              }
            )
        }
        "/v1/diagnostics/battery" -> {
          val d = BatteryDiagnostic.tick(context)
          200 to JSONObject()
            .put("ok", true)
            .put("active", d.active)
            .put("phase", d.phase)
            .put("usbConnected", d.usbConnected)
            .put("targetDropPct", d.targetDropPct)
            .put("startBatteryPct", d.startBatteryPct ?: JSONObject.NULL)
            .put("currentBatteryPct", d.currentBatteryPct ?: JSONObject.NULL)
            .put("endBatteryPct", d.endBatteryPct ?: JSONObject.NULL)
            .put("dropPct", d.dropPct)
            .put("disconnectedObserved", d.disconnectedObserved)
            .put("startedAtMs", d.startedAtMs ?: JSONObject.NULL)
            .put("completedAtMs", d.completedAtMs ?: JSONObject.NULL)
            .put("startChargeCounterUah", d.startChargeCounterUah ?: JSONObject.NULL)
            .put("currentChargeCounterUah", d.currentChargeCounterUah ?: JSONObject.NULL)
            .put("endChargeCounterUah", d.endChargeCounterUah ?: JSONObject.NULL)
            .put("deltaChargeUah", d.deltaChargeUah ?: JSONObject.NULL)
            .put("designCapacityMah", d.designCapacityMah ?: JSONObject.NULL)
            .put("estimatedFullChargeMah", d.estimatedFullChargeMah ?: JSONObject.NULL)
            .put("estimatedHealthPct", d.estimatedHealthPct ?: JSONObject.NULL)
            .put("healthConfidence", d.healthConfidence ?: JSONObject.NULL)
            .put("vendorDesignCapacityMah", d.vendorDesignCapacityMah ?: JSONObject.NULL)
            .put("vendorFullChargeMah", d.vendorFullChargeMah ?: JSONObject.NULL)
            .put("vendorHealthPct", d.vendorHealthPct ?: JSONObject.NULL)
            .put("cycleCount", d.cycleCount ?: JSONObject.NULL)
            .put("vendorHealthText", d.vendorHealthText ?: JSONObject.NULL)
            .put("healthMethod", d.healthMethod ?: JSONObject.NULL)
            .put("instruction", d.instruction)
        }
        "/v1/diagnostics/charging" -> {
          val d = ChargingDiagnostic.tick(context, isDesktopRecentlySeen())
          200 to JSONObject()
            .put("ok", true)
            .put("active", d.active)
            .put("phase", d.phase)
            .put("holdSeconds", d.holdSeconds)
            .put("remainingSeconds", d.remainingSeconds)
            .put("powerSource", d.powerSource)
            .put("startedAtMs", d.startedAtMs ?: JSONObject.NULL)
            .put("wallConnectedAtMs", d.wallConnectedAtMs ?: JSONObject.NULL)
            .put("wallCompletedAtMs", d.wallCompletedAtMs ?: JSONObject.NULL)
            .put("completedAtMs", d.completedAtMs ?: JSONObject.NULL)
            .put("pcCurrentMa", d.pcCurrentMa ?: JSONObject.NULL)
            .put("wallCurrentMa", d.wallCurrentMa ?: JSONObject.NULL)
            .put("deltaMa", d.deltaMa ?: JSONObject.NULL)
            .put("improvementPct", d.improvementPct ?: JSONObject.NULL)
            .put("verdict", d.verdict ?: JSONObject.NULL)
            .put("wallSampleCount", d.wallSampleCount ?: JSONObject.NULL)
            .put("wallCurrentAvgMa", d.wallCurrentAvgMa ?: JSONObject.NULL)
            .put("wallCurrentMinMa", d.wallCurrentMinMa ?: JSONObject.NULL)
            .put("wallCurrentMaxMa", d.wallCurrentMaxMa ?: JSONObject.NULL)
            .put("wallCurrentStdDevMa", d.wallCurrentStdDevMa ?: JSONObject.NULL)
            .put("wallDropEvents", d.wallDropEvents ?: JSONObject.NULL)
            .put("stabilityScore", d.stabilityScore ?: JSONObject.NULL)
            .put("tempStartC", d.tempStartC ?: JSONObject.NULL)
            .put("tempEndC", d.tempEndC ?: JSONObject.NULL)
            .put("tempDeltaC", d.tempDeltaC ?: JSONObject.NULL)
            .put("thermalStatus", d.thermalStatus ?: JSONObject.NULL)
            .put("thermalThrottleLikely", d.thermalThrottleLikely ?: JSONObject.NULL)
            .put("estimatedGainPctPer10Min", d.estimatedGainPctPer10Min ?: JSONObject.NULL)
            .put("instruction", d.instruction)
        }
        else -> 404 to JSONObject().put("ok", false).put("error", "Not found")
      }
    }

    if (method == "POST") {
      return when (path) {
        "/v1/session/ping" -> {
          markDesktopSeen()
          200 to JSONObject().put("ok", true).put("connected", true).put("ts", lastDesktopSeenAtMs.get())
        }
        "/v1/export/contacts" -> {
          val readGranted = ContextCompat.checkSelfPermission(context, android.Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED
          if (!readGranted) {
            return 403 to JSONObject().put("ok", false).put("error", "Missing READ_CONTACTS permission")
          }
          val r = exportContactsToFile(context)
          200 to JSONObject()
            .put("ok", true)
            .put("count", r.count)
            .put("runAsPath", r.relPath)
        }
        "/v1/export/sms" -> {
          val readGranted = ContextCompat.checkSelfPermission(context, android.Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
          if (!readGranted) {
            return 403 to JSONObject().put("ok", false).put("error", "Missing READ_SMS permission")
          }
          val r = exportSmsToFile(context)
          200 to JSONObject()
            .put("ok", true)
            .put("count", r.count)
            .put("runAsPath", r.relPath)
        }
        "/v1/import/contacts" -> {
          val writeGranted = ContextCompat.checkSelfPermission(context, android.Manifest.permission.WRITE_CONTACTS) == PackageManager.PERMISSION_GRANTED
          if (!writeGranted) {
            return 403 to JSONObject().put("ok", false).put("error", "Missing WRITE_CONTACTS permission")
          }
          val text = bodyText ?: ""
          val r = importContactsFromJson(context, text)
          200 to JSONObject()
            .put("ok", true)
            .put("inserted", r.inserted)
            .put("skipped", r.skipped)
        }
        "/v1/import/sms" -> {
          val defaultSmsPkg = Telephony.Sms.getDefaultSmsPackage(context)
          if (defaultSmsPkg != context.packageName) {
            return 409 to JSONObject()
              .put("ok", false)
              .put("error", "Helper must be the default SMS app before importing messages.")
              .put("defaultSmsPackage", defaultSmsPkg ?: JSONObject.NULL)
          }
          val text = bodyText ?: ""
          val r = importSmsFromJson(context, text)
          200 to JSONObject()
            .put("ok", true)
            .put("inserted", r.inserted)
            .put("skipped", r.skipped)
        }
        "/v1/diagnostics/battery/start" -> {
          val targetDropPct = runCatching { JSONObject(bodyText ?: "{}").optInt("targetDropPct", 5) }.getOrDefault(5)
          val d = BatteryDiagnostic.start(context, targetDropPct)
          200 to JSONObject()
            .put("ok", true)
            .put("active", d.active)
            .put("phase", d.phase)
            .put("usbConnected", d.usbConnected)
            .put("targetDropPct", d.targetDropPct)
            .put("startBatteryPct", d.startBatteryPct ?: JSONObject.NULL)
            .put("currentBatteryPct", d.currentBatteryPct ?: JSONObject.NULL)
            .put("dropPct", d.dropPct)
            .put("startChargeCounterUah", d.startChargeCounterUah ?: JSONObject.NULL)
            .put("currentChargeCounterUah", d.currentChargeCounterUah ?: JSONObject.NULL)
            .put("designCapacityMah", d.designCapacityMah ?: JSONObject.NULL)
            .put("vendorDesignCapacityMah", d.vendorDesignCapacityMah ?: JSONObject.NULL)
            .put("vendorFullChargeMah", d.vendorFullChargeMah ?: JSONObject.NULL)
            .put("vendorHealthPct", d.vendorHealthPct ?: JSONObject.NULL)
            .put("cycleCount", d.cycleCount ?: JSONObject.NULL)
            .put("healthMethod", d.healthMethod ?: JSONObject.NULL)
            .put("instruction", d.instruction)
        }
        "/v1/diagnostics/battery/reset" -> {
          val d = BatteryDiagnostic.reset(context)
          200 to JSONObject()
            .put("ok", true)
            .put("active", d.active)
            .put("phase", d.phase)
            .put("usbConnected", d.usbConnected)
            .put("startChargeCounterUah", d.startChargeCounterUah ?: JSONObject.NULL)
            .put("currentChargeCounterUah", d.currentChargeCounterUah ?: JSONObject.NULL)
            .put("designCapacityMah", d.designCapacityMah ?: JSONObject.NULL)
            .put("vendorDesignCapacityMah", d.vendorDesignCapacityMah ?: JSONObject.NULL)
            .put("vendorFullChargeMah", d.vendorFullChargeMah ?: JSONObject.NULL)
            .put("vendorHealthPct", d.vendorHealthPct ?: JSONObject.NULL)
            .put("cycleCount", d.cycleCount ?: JSONObject.NULL)
            .put("healthMethod", d.healthMethod ?: JSONObject.NULL)
            .put("instruction", d.instruction)
        }
        "/v1/diagnostics/charging/start" -> {
          val holdSeconds = runCatching { JSONObject(bodyText ?: "{}").optInt("holdSeconds", 60) }.getOrDefault(60)
          val d = ChargingDiagnostic.start(context, holdSeconds)
          200 to JSONObject()
            .put("ok", true)
            .put("active", d.active)
            .put("phase", d.phase)
            .put("holdSeconds", d.holdSeconds)
            .put("remainingSeconds", d.remainingSeconds)
            .put("powerSource", d.powerSource)
            .put("startedAtMs", d.startedAtMs ?: JSONObject.NULL)
            .put("wallConnectedAtMs", d.wallConnectedAtMs ?: JSONObject.NULL)
            .put("wallCompletedAtMs", d.wallCompletedAtMs ?: JSONObject.NULL)
            .put("completedAtMs", d.completedAtMs ?: JSONObject.NULL)
            .put("pcCurrentMa", d.pcCurrentMa ?: JSONObject.NULL)
            .put("wallCurrentMa", d.wallCurrentMa ?: JSONObject.NULL)
            .put("deltaMa", d.deltaMa ?: JSONObject.NULL)
            .put("improvementPct", d.improvementPct ?: JSONObject.NULL)
            .put("verdict", d.verdict ?: JSONObject.NULL)
            .put("wallSampleCount", d.wallSampleCount ?: JSONObject.NULL)
            .put("wallCurrentAvgMa", d.wallCurrentAvgMa ?: JSONObject.NULL)
            .put("wallCurrentMinMa", d.wallCurrentMinMa ?: JSONObject.NULL)
            .put("wallCurrentMaxMa", d.wallCurrentMaxMa ?: JSONObject.NULL)
            .put("wallCurrentStdDevMa", d.wallCurrentStdDevMa ?: JSONObject.NULL)
            .put("wallDropEvents", d.wallDropEvents ?: JSONObject.NULL)
            .put("stabilityScore", d.stabilityScore ?: JSONObject.NULL)
            .put("tempStartC", d.tempStartC ?: JSONObject.NULL)
            .put("tempEndC", d.tempEndC ?: JSONObject.NULL)
            .put("tempDeltaC", d.tempDeltaC ?: JSONObject.NULL)
            .put("thermalStatus", d.thermalStatus ?: JSONObject.NULL)
            .put("thermalThrottleLikely", d.thermalThrottleLikely ?: JSONObject.NULL)
            .put("estimatedGainPctPer10Min", d.estimatedGainPctPer10Min ?: JSONObject.NULL)
            .put("instruction", d.instruction)
        }
        "/v1/diagnostics/charging/reset" -> {
          val d = ChargingDiagnostic.reset(context)
          200 to JSONObject()
            .put("ok", true)
            .put("active", d.active)
            .put("phase", d.phase)
            .put("holdSeconds", d.holdSeconds)
            .put("remainingSeconds", d.remainingSeconds)
            .put("powerSource", d.powerSource)
            .put("startedAtMs", d.startedAtMs ?: JSONObject.NULL)
            .put("wallConnectedAtMs", d.wallConnectedAtMs ?: JSONObject.NULL)
            .put("wallCompletedAtMs", d.wallCompletedAtMs ?: JSONObject.NULL)
            .put("completedAtMs", d.completedAtMs ?: JSONObject.NULL)
            .put("pcCurrentMa", d.pcCurrentMa ?: JSONObject.NULL)
            .put("wallCurrentMa", d.wallCurrentMa ?: JSONObject.NULL)
            .put("deltaMa", d.deltaMa ?: JSONObject.NULL)
            .put("improvementPct", d.improvementPct ?: JSONObject.NULL)
            .put("verdict", d.verdict ?: JSONObject.NULL)
            .put("wallSampleCount", d.wallSampleCount ?: JSONObject.NULL)
            .put("wallCurrentAvgMa", d.wallCurrentAvgMa ?: JSONObject.NULL)
            .put("wallCurrentMinMa", d.wallCurrentMinMa ?: JSONObject.NULL)
            .put("wallCurrentMaxMa", d.wallCurrentMaxMa ?: JSONObject.NULL)
            .put("wallCurrentStdDevMa", d.wallCurrentStdDevMa ?: JSONObject.NULL)
            .put("wallDropEvents", d.wallDropEvents ?: JSONObject.NULL)
            .put("stabilityScore", d.stabilityScore ?: JSONObject.NULL)
            .put("tempStartC", d.tempStartC ?: JSONObject.NULL)
            .put("tempEndC", d.tempEndC ?: JSONObject.NULL)
            .put("tempDeltaC", d.tempDeltaC ?: JSONObject.NULL)
            .put("thermalStatus", d.thermalStatus ?: JSONObject.NULL)
            .put("thermalThrottleLikely", d.thermalThrottleLikely ?: JSONObject.NULL)
            .put("estimatedGainPctPer10Min", d.estimatedGainPctPer10Min ?: JSONObject.NULL)
            .put("instruction", d.instruction)
        }
        else -> 404 to JSONObject().put("ok", false).put("error", "Not found")
      }
    }

    return 405 to JSONObject().put("ok", false).put("error", "Method not allowed")
  }

  private fun writeJson(out: OutputStream, status: Int, body: JSONObject) {
    val bytes = body.toString().toByteArray(Charsets.UTF_8)
    val reason = when (status) {
      200 -> "OK"
      403 -> "Forbidden"
      409 -> "Conflict"
      404 -> "Not Found"
      405 -> "Method Not Allowed"
      else -> "Error"
    }
    val header =
      "HTTP/1.1 $status $reason\r\n" +
        "Content-Type: application/json; charset=utf-8\r\n" +
        "Content-Length: ${bytes.size}\r\n" +
        "Connection: close\r\n" +
        "\r\n"
    out.write(header.toByteArray(Charsets.UTF_8))
    out.write(bytes)
    out.flush()
  }

  private fun markDesktopSeen() {
    lastDesktopSeenAtMs.set(System.currentTimeMillis())
  }

  private fun isDesktopRecentlySeen(windowMs: Long = 5000): Boolean {
    val last = lastDesktopSeenAtMs.get()
    if (last <= 0) return false
    return System.currentTimeMillis() - last <= windowMs
  }

  companion object {
    private const val TAG = "PhoneTransferHelper"
    private const val HELPER_API_SCHEMA_VERSION = 1
  }
}
