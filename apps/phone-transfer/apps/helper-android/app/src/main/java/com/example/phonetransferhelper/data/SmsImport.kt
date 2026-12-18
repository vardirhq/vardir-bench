package dev.madsens.phonetransfer.helper.data

import android.content.ContentValues
import android.content.Context
import android.provider.Telephony
import org.json.JSONArray
import org.json.JSONObject

data class SmsImportResult(
  val inserted: Int,
  val skipped: Int
)

fun importSmsFromJson(context: Context, jsonText: String): SmsImportResult {
  val trimmed = jsonText.trim()
  val parsed = when {
    trimmed.startsWith("{") -> runCatching { JSONObject(trimmed) }.getOrElse { JSONObject().put("sms", JSONArray()) }
    trimmed.startsWith("[") -> runCatching { JSONObject().put("sms", JSONArray(trimmed)) }.getOrElse { JSONObject().put("sms", JSONArray()) }
    else -> JSONObject().put("sms", JSONArray())
  }

  val smsArr = parsed.optJSONArray("sms") ?: JSONArray()
  val resolver = context.contentResolver
  var inserted = 0
  var skipped = 0

  for (i in 0 until smsArr.length()) {
    val obj = smsArr.optJSONObject(i)
    if (obj == null) {
      skipped += 1
      continue
    }

    val values = ContentValues()
    if (obj.has("address") && !obj.isNull("address")) values.put(Telephony.Sms.ADDRESS, obj.optString("address", ""))
    if (obj.has("body") && !obj.isNull("body")) values.put(Telephony.Sms.BODY, obj.optString("body", ""))

    val date = if (obj.has("date")) obj.optLong("date", System.currentTimeMillis()) else System.currentTimeMillis()
    values.put(Telephony.Sms.DATE, date)

    val typeRaw = obj.optInt("type", Telephony.Sms.MESSAGE_TYPE_INBOX)
    val type = when (typeRaw) {
      Telephony.Sms.MESSAGE_TYPE_INBOX,
      Telephony.Sms.MESSAGE_TYPE_SENT,
      Telephony.Sms.MESSAGE_TYPE_DRAFT,
      Telephony.Sms.MESSAGE_TYPE_OUTBOX,
      Telephony.Sms.MESSAGE_TYPE_FAILED,
      Telephony.Sms.MESSAGE_TYPE_QUEUED -> typeRaw
      else -> Telephony.Sms.MESSAGE_TYPE_INBOX
    }
    values.put(Telephony.Sms.TYPE, type)
    values.put(Telephony.Sms.READ, if (obj.optBoolean("read", true)) 1 else 0)

    try {
      val uri = resolver.insert(Telephony.Sms.CONTENT_URI, values)
      if (uri != null) inserted += 1 else skipped += 1
    } catch (_: Throwable) {
      skipped += 1
    }
  }

  return SmsImportResult(inserted = inserted, skipped = skipped)
}
