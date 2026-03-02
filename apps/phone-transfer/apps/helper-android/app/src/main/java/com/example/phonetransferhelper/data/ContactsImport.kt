package dev.madsens.phonetransfer.helper.data

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.provider.ContactsContract
import org.json.JSONArray
import org.json.JSONObject

data class ContactsImportResult(
  val inserted: Int,
  val skipped: Int
)

fun importContactsFromJson(context: Context, jsonText: String): ContactsImportResult {
  val parsed = try {
    val trimmed = jsonText.trim()
    if (trimmed.startsWith("[")) {
      JSONObject().put("schemaVersion", 0).put("contacts", JSONArray(trimmed))
    } else {
      JSONObject(trimmed)
    }
  } catch (_: Throwable) {
    JSONObject().put("schemaVersion", 0).put("contacts", JSONArray())
  }

  val contactsArr = parsed.optJSONArray("contacts") ?: JSONArray()

  val resolver = context.contentResolver
  var inserted = 0
  var skipped = 0

  for (i in 0 until contactsArr.length()) {
    val obj = contactsArr.optJSONObject(i)
    if (obj == null) {
      skipped += 1
      continue
    }

    val displayName = (obj.optString("displayName") ?: "").trim()
    if (displayName.isEmpty()) {
      skipped += 1
      continue
    }

    try {
      val rawUri = resolver.insert(
        ContactsContract.RawContacts.CONTENT_URI,
        ContentValues().apply {
          put(ContactsContract.RawContacts.ACCOUNT_TYPE, null as String?)
          put(ContactsContract.RawContacts.ACCOUNT_NAME, null as String?)
        }
      )
      if (rawUri == null) {
        skipped += 1
        continue
      }

      val rawId = ContentUris.parseId(rawUri)

      val structured = obj.optJSONObject("structuredName")
      val givenName = structured?.optString("givenName")?.takeIf { it.isNotBlank() }
      val familyName = structured?.optString("familyName")?.takeIf { it.isNotBlank() }
      val middleName = structured?.optString("middleName")?.takeIf { it.isNotBlank() }
      val prefix = structured?.optString("prefix")?.takeIf { it.isNotBlank() }
      val suffix = structured?.optString("suffix")?.takeIf { it.isNotBlank() }

      resolver.insert(
        ContactsContract.Data.CONTENT_URI,
        ContentValues().apply {
          put(ContactsContract.Data.RAW_CONTACT_ID, rawId)
          put(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE)
          put(ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME, displayName)
          if (givenName != null) put(ContactsContract.CommonDataKinds.StructuredName.GIVEN_NAME, givenName)
          if (familyName != null) put(ContactsContract.CommonDataKinds.StructuredName.FAMILY_NAME, familyName)
          if (middleName != null) put(ContactsContract.CommonDataKinds.StructuredName.MIDDLE_NAME, middleName)
          if (prefix != null) put(ContactsContract.CommonDataKinds.StructuredName.PREFIX, prefix)
          if (suffix != null) put(ContactsContract.CommonDataKinds.StructuredName.SUFFIX, suffix)
        }
      )

      val phones = obj.optJSONArray("phones") ?: JSONArray()
      for (pi in 0 until phones.length()) {
        val p = phones.optJSONObject(pi) ?: continue
        val number = (p.optString("number") ?: "").trim()
        if (number.isEmpty()) continue
        val type = p.optInt("type", ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE)
        val label = p.optString("label")?.takeIf { it.isNotBlank() }
        val isPrimary = if (p.has("isPrimary")) p.optBoolean("isPrimary", false) else false

        resolver.insert(
          ContactsContract.Data.CONTENT_URI,
          ContentValues().apply {
            put(ContactsContract.Data.RAW_CONTACT_ID, rawId)
            put(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE)
            put(ContactsContract.CommonDataKinds.Phone.NUMBER, number)
            put(ContactsContract.CommonDataKinds.Phone.TYPE, type)
            if (type == ContactsContract.CommonDataKinds.Phone.TYPE_CUSTOM && label != null) {
              put(ContactsContract.CommonDataKinds.Phone.LABEL, label)
            }
            if (isPrimary) put(ContactsContract.Data.IS_PRIMARY, 1)
          }
        )
      }

      val emails = obj.optJSONArray("emails") ?: JSONArray()
      for (ei in 0 until emails.length()) {
        val e = emails.optJSONObject(ei) ?: continue
        val address = (e.optString("address") ?: "").trim()
        if (address.isEmpty()) continue
        val type = e.optInt("type", ContactsContract.CommonDataKinds.Email.TYPE_HOME)
        val label = e.optString("label")?.takeIf { it.isNotBlank() }
        val isPrimary = if (e.has("isPrimary")) e.optBoolean("isPrimary", false) else false

        resolver.insert(
          ContactsContract.Data.CONTENT_URI,
          ContentValues().apply {
            put(ContactsContract.Data.RAW_CONTACT_ID, rawId)
            put(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Email.CONTENT_ITEM_TYPE)
            put(ContactsContract.CommonDataKinds.Email.ADDRESS, address)
            put(ContactsContract.CommonDataKinds.Email.TYPE, type)
            if (type == ContactsContract.CommonDataKinds.Email.TYPE_CUSTOM && label != null) {
              put(ContactsContract.CommonDataKinds.Email.LABEL, label)
            }
            if (isPrimary) put(ContactsContract.Data.IS_PRIMARY, 1)
          }
        )
      }

      inserted += 1
    } catch (_: Throwable) {
      skipped += 1
    }
  }

  return ContactsImportResult(inserted = inserted, skipped = skipped)
}
