package dev.madsens.phonetransfer.helper.data

import android.content.Context
import android.provider.ContactsContract
import android.provider.ContactsContract.Data
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class ContactsExportResult(
  val count: Int,
  val relPath: String
)

fun exportContactsToFile(context: Context): ContactsExportResult {
  val outDir = File(context.filesDir, "exports")
  outDir.mkdirs()

  val outFile = File(outDir, "contacts.json")

  val arr = JSONArray()
  val resolver = context.contentResolver
  resolver.query(
    ContactsContract.Contacts.CONTENT_URI,
    arrayOf(
      ContactsContract.Contacts._ID,
      ContactsContract.Contacts.DISPLAY_NAME_PRIMARY,
      ContactsContract.Contacts.STARRED
    ),
    null,
    null,
    null
  )?.use { cursor ->
    val idIdx = cursor.getColumnIndexOrThrow(ContactsContract.Contacts._ID)
    val nameIdx = cursor.getColumnIndexOrThrow(ContactsContract.Contacts.DISPLAY_NAME_PRIMARY)
    val starredIdx = cursor.getColumnIndexOrThrow(ContactsContract.Contacts.STARRED)
    while (cursor.moveToNext()) {
      val id = cursor.getString(idIdx) ?: continue
      val name = cursor.getString(nameIdx) ?: ""
      val starred = cursor.getInt(starredIdx) != 0

      val structured = JSONObject()
      val phones = JSONArray()
      val emails = JSONArray()

      resolver.query(
        Data.CONTENT_URI,
        arrayOf(
          Data.MIMETYPE,
          Data.DATA1,
          Data.DATA2,
          Data.DATA3,
          Data.DATA4,
          Data.DATA5,
          Data.DATA6,
          Data.IS_PRIMARY
        ),
        "${Data.CONTACT_ID}=? AND (${Data.MIMETYPE}=? OR ${Data.MIMETYPE}=? OR ${Data.MIMETYPE}=?)",
        arrayOf(
          id,
          ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE,
          ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE,
          ContactsContract.CommonDataKinds.Email.CONTENT_ITEM_TYPE
        ),
        null
      )?.use { dc ->
        val mimeIdx = dc.getColumnIndexOrThrow(Data.MIMETYPE)
        val data1Idx = dc.getColumnIndexOrThrow(Data.DATA1)
        val data2Idx = dc.getColumnIndexOrThrow(Data.DATA2)
        val data3Idx = dc.getColumnIndexOrThrow(Data.DATA3)
        val data4Idx = dc.getColumnIndexOrThrow(Data.DATA4)
        val data5Idx = dc.getColumnIndexOrThrow(Data.DATA5)
        val data6Idx = dc.getColumnIndexOrThrow(Data.DATA6)
        val primaryIdx = dc.getColumnIndexOrThrow(Data.IS_PRIMARY)

        while (dc.moveToNext()) {
          val mime = dc.getString(mimeIdx) ?: continue
          val isPrimary = dc.getInt(primaryIdx) != 0

          if (mime == ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE) {
            // StructuredName mapping uses Data.DATA* columns:
            // DISPLAY_NAME = DATA1
            // GIVEN_NAME   = DATA2
            // FAMILY_NAME  = DATA3
            // PREFIX       = DATA4
            // MIDDLE_NAME  = DATA5
            // SUFFIX       = DATA6
            val display = dc.getString(data1Idx) ?: name
            val given = dc.getString(data2Idx) ?: ""
            val family = dc.getString(data3Idx) ?: ""
            val prefix = dc.getString(data4Idx) ?: ""
            val middle = dc.getString(data5Idx) ?: ""
            val suffix = dc.getString(data6Idx) ?: ""

            structured.put("displayName", display)
            structured.put("givenName", given)
            structured.put("familyName", family)
            structured.put("middleName", middle)
            structured.put("prefix", prefix)
            structured.put("suffix", suffix)
          }

          if (mime == ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE) {
            val number = (dc.getString(data1Idx) ?: "").trim()
            if (number.isEmpty()) continue
            val type = dc.getInt(data2Idx)
            val label = dc.getString(data3Idx)
            phones.put(
              JSONObject().apply {
                put("number", number)
                put("type", type)
                if (!label.isNullOrBlank()) put("label", label)
                put("isPrimary", isPrimary)
              }
            )
          }

          if (mime == ContactsContract.CommonDataKinds.Email.CONTENT_ITEM_TYPE) {
            val address = (dc.getString(data1Idx) ?: "").trim()
            if (address.isEmpty()) continue
            val type = dc.getInt(data2Idx)
            val label = dc.getString(data3Idx)
            emails.put(
              JSONObject().apply {
                put("address", address)
                put("type", type)
                if (!label.isNullOrBlank()) put("label", label)
                put("isPrimary", isPrimary)
              }
            )
          }
        }
      }

      arr.put(
        JSONObject().apply {
          put("id", id)
          put("displayName", name)
          put("starred", starred)
          if (structured.length() > 0) put("structuredName", structured)
          put("phones", phones)
          put("emails", emails)
        }
      )
    }
  }

  val root = JSONObject()
  root.put("schemaVersion", 1)
  root.put("createdAt", System.currentTimeMillis())
  root.put("count", arr.length())
  root.put("contacts", arr)

  outFile.writeText(root.toString(2), Charsets.UTF_8)

  return ContactsExportResult(count = arr.length(), relPath = "files/exports/contacts.json")
}
