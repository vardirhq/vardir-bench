package dev.madsens.phonetransfer.helper

import android.content.ContentProviderOperation
import android.content.ContentResolver
import android.content.Context
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds as Kinds
import android.provider.ContactsContract.Data
import android.provider.ContactsContract.RawContacts
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/**
 * Contacts that live only on the phone (or its SIM) are copied. Contacts that
 * belong to an account that syncs them (Google, Samsung, Exchange, WhatsApp…)
 * are left out: they come back when the customer signs in on the new phone,
 * and copying them as well would give every one of them a twin.
 */
object Contacts {
  private val KINDS = setOf(
    Kinds.StructuredName.CONTENT_ITEM_TYPE,
    Kinds.Phone.CONTENT_ITEM_TYPE,
    Kinds.Email.CONTENT_ITEM_TYPE,
    Kinds.Organization.CONTENT_ITEM_TYPE,
    Kinds.StructuredPostal.CONTENT_ITEM_TYPE,
    Kinds.Note.CONTENT_ITEM_TYPE,
    Kinds.Event.CONTENT_ITEM_TYPE,
    Kinds.Website.CONTENT_ITEM_TYPE,
    Kinds.Nickname.CONTENT_ITEM_TYPE,
    Kinds.Relation.CONTENT_ITEM_TYPE,
    Kinds.Im.CONTENT_ITEM_TYPE,
    Kinds.SipAddress.CONTENT_ITEM_TYPE,
    Kinds.Photo.CONTENT_ITEM_TYPE,
  )
  private val DATA = (1..14).map { "data$it" }

  private class Raw(val id: Long, val accountType: String?, val starred: Boolean)

  private fun syncedTypes(): Set<String> = ContentResolver.getSyncAdapterTypes()
    .filter { it.authority == ContactsContract.AUTHORITY }
    .map { it.accountType }
    .toSet()

  private fun raws(context: Context): List<Raw> {
    val out = mutableListOf<Raw>()
    context.contentResolver.query(
      RawContacts.CONTENT_URI,
      arrayOf(RawContacts._ID, RawContacts.ACCOUNT_TYPE, RawContacts.STARRED),
      "${RawContacts.DELETED}=0", null, null,
    )?.use { c ->
      while (c.moveToNext()) out += Raw(c.getLong(0), c.getString(1), c.getInt(2) != 0)
    }
    return out
  }

  /** {"copy": n, "elsewhere": {"com.google": n, …}} */
  fun counts(context: Context): JSONObject {
    val synced = syncedTypes()
    val elsewhere = JSONObject()
    var copy = 0
    for (raw in raws(context)) {
      val type = raw.accountType
      if (type != null && type in synced) {
        elsewhere.put(type, elsewhere.optInt(type) + 1)
      } else {
        copy += 1
      }
    }
    return JSONObject().put("copy", copy).put("elsewhere", elsewhere)
  }

  fun export(context: Context): JSONObject {
    val synced = syncedTypes()
    val keep = raws(context).filter { it.accountType == null || it.accountType !in synced }
    val rows = HashMap<Long, JSONArray>()
    val wanted = keep.map { it.id }.toHashSet()

    context.contentResolver.query(
      Data.CONTENT_URI,
      arrayOf(Data.RAW_CONTACT_ID, Data.MIMETYPE, Data.IS_PRIMARY, Data.IS_SUPER_PRIMARY, Data.DATA15) +
        DATA.toTypedArray(),
      null, null, null,
    )?.use { c ->
      while (c.moveToNext()) {
        val raw = c.getLong(0)
        val mime = c.getString(1) ?: continue
        if (raw !in wanted || mime !in KINDS) continue
        val row = JSONObject().put("mime", mime)
        if (c.getInt(2) != 0) row.put("primary", true)
        if (c.getInt(3) != 0) row.put("super_primary", true)
        if (mime == Kinds.Photo.CONTENT_ITEM_TYPE) {
          val photo = c.getBlob(4) ?: continue
          row.put("photo", Base64.encodeToString(photo, Base64.NO_WRAP))
        } else {
          DATA.forEachIndexed { i, name -> c.getString(5 + i)?.let { row.put(name, it) } }
        }
        rows.getOrPut(raw) { JSONArray() }.put(row)
      }
    }

    val contacts = JSONArray()
    for (raw in keep) {
      val r = rows[raw.id] ?: continue
      contacts.put(JSONObject().put("starred", raw.starred).put("rows", r))
    }
    return JSONObject().put("contacts", contacts)
  }

  /** {"added": n, "already": n, "failed": n} */
  fun import(context: Context, json: JSONObject): JSONObject {
    val resolver = context.contentResolver
    val existing = existingPeople(context)
    var added = 0
    var already = 0
    var failed = 0

    val contacts = json.optJSONArray("contacts") ?: JSONArray()
    for (i in 0 until contacts.length()) {
      val contact = contacts.optJSONObject(i) ?: continue
      val rows = contact.optJSONArray("rows") ?: JSONArray()
      val person = Person.of(rows)
      if (existing.any { it.sameAs(person) }) {
        already += 1
        continue
      }

      val ops = arrayListOf(
        ContentProviderOperation.newInsert(RawContacts.CONTENT_URI)
          .withValue(RawContacts.ACCOUNT_TYPE, null)
          .withValue(RawContacts.ACCOUNT_NAME, null)
          .withValue(RawContacts.STARRED, if (contact.optBoolean("starred")) 1 else 0)
          .build()
      )
      for (j in 0 until rows.length()) {
        val row = rows.optJSONObject(j) ?: continue
        val mime = row.optString("mime")
        if (mime !in KINDS) continue
        val op = ContentProviderOperation.newInsert(Data.CONTENT_URI)
          .withValueBackReference(Data.RAW_CONTACT_ID, 0)
          .withValue(Data.MIMETYPE, mime)
        if (row.optBoolean("primary")) op.withValue(Data.IS_PRIMARY, 1)
        if (row.optBoolean("super_primary")) op.withValue(Data.IS_SUPER_PRIMARY, 1)
        if (mime == Kinds.Photo.CONTENT_ITEM_TYPE) {
          val photo = runCatching { Base64.decode(row.optString("photo"), Base64.NO_WRAP) }.getOrNull()
            ?: continue
          op.withValue(Kinds.Photo.PHOTO, photo)
        } else {
          for (name in DATA) if (row.has(name)) op.withValue(name, row.getString(name))
        }
        ops += op.build()
      }

      try {
        resolver.applyBatch(ContactsContract.AUTHORITY, ops)
        existing += person
        added += 1
      } catch (_: Exception) {
        failed += 1
      }
    }
    return JSONObject().put("added", added).put("already", already).put("failed", failed)
  }

  /**
   * Enough of a contact to tell whether the new phone already has it: the
   * same name and a number or address in common. A contact with neither is
   * matched on its other details (a company, a street address…).
   */
  private class Person(val name: String, val ways: Set<String>, val others: Set<String>) {
    fun sameAs(other: Person): Boolean {
      if (name != other.name) return false
      if (ways.isNotEmpty() || other.ways.isNotEmpty()) return ways.any { it in other.ways }
      if (others.isNotEmpty() || other.others.isNotEmpty()) return others.any { it in other.others }
      return name.isNotEmpty()
    }

    companion object {
      fun normName(text: String?) = (text ?: "").trim().lowercase().replace(Regex("\\s+"), " ")

      /** What one row adds: a name, a way to reach them, or another detail. */
      fun read(mime: String?, data1: String?, person: Builder) {
        when (mime) {
          null, Kinds.Photo.CONTENT_ITEM_TYPE -> Unit
          Kinds.StructuredName.CONTENT_ITEM_TYPE -> person.name = normName(data1)
          Kinds.Phone.CONTENT_ITEM_TYPE -> {
            val digits = (data1 ?: "").filter { it.isDigit() }
            if (digits.length >= 3) person.ways += "tel:" + digits.takeLast(9)
          }
          Kinds.Email.CONTENT_ITEM_TYPE ->
            data1?.trim()?.lowercase()?.takeIf { it.contains('@') }?.let { person.ways += "mail:$it" }
          else -> data1?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }?.let { person.others += "$mime:$it" }
        }
      }

      fun of(rows: JSONArray): Person {
        val b = Builder()
        for (i in 0 until rows.length()) {
          val row = rows.optJSONObject(i) ?: continue
          read(row.optString("mime"), row.optString("data1"), b)
        }
        return b.build()
      }
    }

    class Builder {
      var name = ""
      val ways = HashSet<String>()
      val others = HashSet<String>()
      fun build() = Person(name, ways, others)
    }
  }

  /** Everyone on this phone, whatever account they are in, one per visible contact. */
  private fun existingPeople(context: Context): MutableList<Person> {
    val people = HashMap<Long, Person.Builder>()
    context.contentResolver.query(
      Data.CONTENT_URI,
      arrayOf(Data.CONTACT_ID, Data.MIMETYPE, Data.DATA1),
      null, null, null,
    )?.use { c ->
      while (c.moveToNext()) {
        val mime = c.getString(1)
        if (mime !in KINDS) continue
        Person.read(mime, c.getString(2), people.getOrPut(c.getLong(0)) { Person.Builder() })
      }
    }
    return people.values.map { it.build() }.toMutableList()
  }
}
