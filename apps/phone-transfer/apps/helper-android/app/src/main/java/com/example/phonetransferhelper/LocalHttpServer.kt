package com.example.phonetransferhelper

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.example.phonetransferhelper.data.DeviceDiagnostics
import com.example.phonetransferhelper.data.collectCounts
import com.example.phonetransferhelper.data.exportContactsToFile
import com.example.phonetransferhelper.data.exportSmsToFile
import com.example.phonetransferhelper.data.importContactsFromJson
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicBoolean
import android.util.Log

class LocalHttpServer(private val context: Context) {
  private val running = AtomicBoolean(false)
  private var thread: Thread? = null
  private var serverSocket: ServerSocket? = null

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

      val bodyText = if (contentLength > 0) readBody(inputStream, contentLength) else null
      val (status, body) = route(method, path, bodyText)
      writeJson(s.getOutputStream(), status, body)
    }
  }

  private fun readBody(input: InputStream, len: Int): String {
    val buf = ByteArray(len)
    var off = 0
    while (off < len) {
      val n = input.read(buf, off, len - off)
      if (n <= 0) break
      off += n
    }
    return String(buf, 0, off, Charsets.UTF_8)
  }

  private fun route(method: String, path: String, bodyText: String?): Pair<Int, JSONObject> {
    if (method == "GET") {
      return when (path) {
        "/v1/health" -> 200 to JSONObject().put("ok", true).put("version", "0.1.0")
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
        else -> 404 to JSONObject().put("ok", false).put("error", "Not found")
      }
    }

    if (method == "POST") {
      return when (path) {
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

  companion object {
    private const val TAG = "PhoneTransferHelper"
  }
}
