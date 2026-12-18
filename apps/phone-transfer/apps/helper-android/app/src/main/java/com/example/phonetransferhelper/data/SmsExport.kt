package dev.madsens.phonetransfer.helper.data

import android.content.Context
import android.provider.Telephony
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class SmsExportResult(
  val count: Int,
  val relPath: String
)

fun exportSmsToFile(context: Context): SmsExportResult {
  val outDir = File(context.filesDir, "exports")
  outDir.mkdirs()

  val outFile = File(outDir, "sms.json")

  val resolver = context.contentResolver
  val arr = JSONArray()

  resolver.query(
    Telephony.Sms.CONTENT_URI,
    arrayOf(
      Telephony.Sms._ID,
      Telephony.Sms.ADDRESS,
      Telephony.Sms.DATE,
      Telephony.Sms.TYPE,
      Telephony.Sms.BODY,
      Telephony.Sms.READ,
      Telephony.Sms.THREAD_ID
    ),
    null,
    null,
    "${Telephony.Sms.DATE} ASC"
  )?.use { cursor ->
    val idIdx = cursor.getColumnIndexOrThrow(Telephony.Sms._ID)
    val addrIdx = cursor.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
    val dateIdx = cursor.getColumnIndexOrThrow(Telephony.Sms.DATE)
    val typeIdx = cursor.getColumnIndexOrThrow(Telephony.Sms.TYPE)
    val bodyIdx = cursor.getColumnIndexOrThrow(Telephony.Sms.BODY)
    val readIdx = cursor.getColumnIndexOrThrow(Telephony.Sms.READ)
    val threadIdx = cursor.getColumnIndexOrThrow(Telephony.Sms.THREAD_ID)

    while (cursor.moveToNext()) {
      val id = cursor.getString(idIdx) ?: continue
      val address = cursor.getString(addrIdx)
      val date = cursor.getLong(dateIdx)
      val type = cursor.getInt(typeIdx)
      val body = cursor.getString(bodyIdx)
      val read = cursor.getInt(readIdx) != 0
      val threadId = cursor.getLong(threadIdx)

      arr.put(
        JSONObject().apply {
          put("id", id)
          if (address != null) put("address", address)
          put("date", date)
          put("type", type)
          if (body != null) put("body", body)
          put("read", read)
          put("threadId", threadId)
        }
      )
    }
  }

  val root = JSONObject()
  root.put("schemaVersion", 1)
  root.put("createdAt", System.currentTimeMillis())
  root.put("count", arr.length())
  root.put("sms", arr)

  outFile.writeText(root.toString(2), Charsets.UTF_8)

  return SmsExportResult(count = arr.length(), relPath = "files/exports/sms.json")
}

