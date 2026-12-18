package dev.madsens.phonetransfer.helper

import android.content.ContentValues
import android.content.Context
import android.provider.Telephony.Sms
import org.json.JSONArray
import org.json.JSONObject

/** Text messages (SMS). Picture and group messages (MMS) are not copied. */
object Messages {
  private val TYPES = setOf(
    Sms.MESSAGE_TYPE_INBOX,
    Sms.MESSAGE_TYPE_SENT,
    Sms.MESSAGE_TYPE_DRAFT,
    Sms.MESSAGE_TYPE_OUTBOX,
    Sms.MESSAGE_TYPE_FAILED,
    Sms.MESSAGE_TYPE_QUEUED,
  )

  fun count(context: Context): Int =
    context.contentResolver.query(Sms.CONTENT_URI, arrayOf(Sms._ID), null, null, null)
      ?.use { it.count } ?: 0

  fun export(context: Context): JSONObject {
    val list = JSONArray()
    context.contentResolver.query(
      Sms.CONTENT_URI,
      arrayOf(Sms.ADDRESS, Sms.BODY, Sms.DATE, Sms.DATE_SENT, Sms.TYPE, Sms.READ, Sms.SEEN),
      null, null, "${Sms.DATE} ASC",
    )?.use { c ->
      while (c.moveToNext()) {
        val m = JSONObject()
        c.getString(0)?.let { m.put("address", it) }
        c.getString(1)?.let { m.put("body", it) }
        m.put("date", c.getLong(2))
        m.put("date_sent", c.getLong(3))
        m.put("type", c.getInt(4))
        m.put("read", c.getInt(5) != 0)
        m.put("seen", c.getInt(6) != 0)
        list.put(m)
      }
    }
    return JSONObject().put("messages", list)
  }

  private fun key(type: Int, address: String?, date: Long, body: String?): String {
    val who = (address ?: "").filter { it.isDigit() }.takeLast(9).ifEmpty { address ?: "" }
    return "$type|$who|$date|${body ?: ""}"
  }

  /** {"added": n, "already": n, "failed": n}. Needs the default SMS app role. */
  fun import(context: Context, json: JSONObject): JSONObject {
    val resolver = context.contentResolver
    val have = HashSet<String>()
    resolver.query(
      Sms.CONTENT_URI, arrayOf(Sms.TYPE, Sms.ADDRESS, Sms.DATE, Sms.BODY), null, null, null,
    )?.use { c ->
      while (c.moveToNext()) have += key(c.getInt(0), c.getString(1), c.getLong(2), c.getString(3))
    }

    var added = 0
    var already = 0
    var failed = 0
    val batch = ArrayList<ContentValues>()
    fun flush() {
      if (batch.isEmpty()) return
      val n = try { resolver.bulkInsert(Sms.CONTENT_URI, batch.toTypedArray()) } catch (_: Exception) { 0 }
      added += n
      failed += batch.size - n
      batch.clear()
    }

    val messages = json.optJSONArray("messages") ?: JSONArray()
    for (i in 0 until messages.length()) {
      val m = messages.optJSONObject(i) ?: continue
      val type = m.optInt("type", Sms.MESSAGE_TYPE_INBOX).takeIf { it in TYPES } ?: Sms.MESSAGE_TYPE_INBOX
      val address = if (m.has("address")) m.getString("address") else null
      val body = if (m.has("body")) m.getString("body") else null
      val date = m.optLong("date", 0)
      if (!have.add(key(type, address, date, body))) {
        already += 1
        continue
      }
      batch += ContentValues().apply {
        put(Sms.TYPE, type)
        put(Sms.ADDRESS, address)
        put(Sms.BODY, body)
        put(Sms.DATE, date)
        put(Sms.DATE_SENT, m.optLong("date_sent", 0))
        put(Sms.READ, if (m.optBoolean("read", true)) 1 else 0)
        put(Sms.SEEN, if (m.optBoolean("seen", true)) 1 else 0)
      }
      if (batch.size >= 500) flush()
    }
    flush()
    return JSONObject().put("added", added).put("already", already).put("failed", failed)
  }
}
