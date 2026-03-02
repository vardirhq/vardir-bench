package dev.madsens.phonetransfer.helper.data

import android.content.Context
import android.provider.ContactsContract
import android.provider.MediaStore
import android.provider.Telephony

private fun safeCount(context: Context, uri: android.net.Uri): Int? {
  return try {
    context.contentResolver.query(uri, arrayOf("_id"), null, null, null)?.use { it.count }
  } catch (_: SecurityException) {
    null
  } catch (_: Throwable) {
    null
  }
}

fun collectCounts(context: Context): DataCounts {
  val contacts = safeCount(context, ContactsContract.Contacts.CONTENT_URI)
  val images = safeCount(context, MediaStore.Images.Media.EXTERNAL_CONTENT_URI)
  val videos = safeCount(context, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
  val audio = safeCount(context, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI)
  val sms = safeCount(context, Telephony.Sms.CONTENT_URI)

  return DataCounts(
    contactsCount = contacts,
    imagesCount = images,
    videosCount = videos,
    audioCount = audio,
    smsCount = sms
  )
}

