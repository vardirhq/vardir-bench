package dev.madsens.phonetransfer.helper

import android.content.Context
import android.net.LocalServerSocket
import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.os.Build
import android.provider.Telephony
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import kotlin.concurrent.thread

/**
 * One request per connection on the abstract socket @bench-phone-helper,
 * which Bench reaches with `adb forward tcp:0 localabstract:bench-phone-helper`.
 *
 *   request:  "<token> <command> <body length>\n" then the body
 *   reply:    "ok <length>\n" then the body, or "error <code> <message>\n"
 *
 * Only adb's own connections are served (it runs as the shell user, or root on
 * a rooted phone); other apps on the phone are turned away before anything is
 * read, and the token keeps other programs on the PC out of the forwarded port.
 */
class Server(
  private val context: Context,
  @Volatile var token: String,
  private val touched: () -> Unit,
  private val finished: () -> Unit,
) {
  private val socket = LocalServerSocket(NAME)
  @Volatile private var running = true

  fun start() {
    thread(name = "bench-helper", isDaemon = true) {
      while (running) {
        val client = try { socket.accept() } catch (_: IOException) { break }
        if (!running) { client.close(); break }
        thread(isDaemon = true) { client.use { serve(it) } }
      }
    }
  }

  fun stop() {
    running = false
    // accept() is not woken by close() on every Android version; a connection is.
    runCatching { LocalSocket().use { it.connect(LocalSocketAddress(NAME)) } }
    runCatching { socket.close() }
  }

  private fun serve(client: LocalSocket) {
    val uid = runCatching { client.peerCredentials.uid }.getOrDefault(-1)
    if (uid != SHELL_UID && uid != ROOT_UID) return

    val input = DataInputStream(client.inputStream)
    val out = client.outputStream
    val reply = try {
      val header = readLine(input).split(' ')
      if (header.size != 3) throw Refused("bad-request", "Bad request.")
      if (!same(header[0], token)) throw Refused("bad-token", "Wrong session.")
      val length = header[2].toIntOrNull() ?: throw Refused("bad-request", "Bad length.")
      if (length < 0 || length > MAX_BODY) throw Refused("too-big", "Too much at once.")
      val body = ByteArray(length).also { input.readFully(it) }
      touched()
      "ok".toByteArray() to handle(header[1], body)
    } catch (e: Refused) {
      ("error ${e.code} ${e.message}").toByteArray() to null
    } catch (e: SecurityException) {
      "error no-permission ${oneLine(e.message)}".toByteArray() to null
    } catch (e: Exception) {
      "error failed ${oneLine(e.message ?: e.javaClass.simpleName)}".toByteArray() to null
    }

    val (status, body) = reply
    if (body == null) {
      out.write(status + '\n'.code.toByte())
    } else {
      out.write(status + " ${body.size}\n".toByteArray())
      out.write(body)
    }
    out.flush()
  }

  private fun handle(command: String, body: ByteArray): ByteArray = when (command) {
    "hello" -> JSONObject()
      .put("helper", 1)
      .put("sdk", Build.VERSION.SDK_INT)
      .put("sms_app", Telephony.Sms.getDefaultSmsPackage(context) == context.packageName)
      .toString().toByteArray()
    "counts" -> JSONObject()
      .put("contacts", Contacts.counts(context))
      .put("messages", Messages.count(context))
      .toString().toByteArray()
    "export-contacts" -> Contacts.export(context).toString().toByteArray()
    "export-messages" -> Messages.export(context).toString().toByteArray()
    "import-contacts" -> Contacts.import(context, JSONObject(String(body))).toString().toByteArray()
    "import-messages" -> {
      if (Telephony.Sms.getDefaultSmsPackage(context) != context.packageName) {
        throw Refused("not-sms-app", "The helper is not the default SMS app.")
      }
      Messages.import(context, JSONObject(String(body))).toString().toByteArray()
    }
    "bye" -> { finished(); ByteArray(0) }
    else -> throw Refused("unknown", "Unknown command.")
  }

  private class Refused(val code: String, message: String) : Exception(message)

  companion object {
    const val NAME = "bench-phone-helper"
    private const val SHELL_UID = 2000
    private const val ROOT_UID = 0
    private const val MAX_BODY = 512 * 1024 * 1024

    private fun same(a: String, b: String) =
      MessageDigest.isEqual(a.toByteArray(), b.toByteArray())

    private fun oneLine(text: String?) = (text ?: "").replace('\n', ' ').take(300)

    private fun readLine(input: InputStream): String {
      val buf = ByteArrayOutputStream()
      while (true) {
        val b = input.read()
        if (b < 0 || b == '\n'.code) break
        if (buf.size() >= 256) throw Refused("bad-request", "Header too long.")
        buf.write(b)
      }
      return buf.toString("UTF-8")
    }
  }
}
