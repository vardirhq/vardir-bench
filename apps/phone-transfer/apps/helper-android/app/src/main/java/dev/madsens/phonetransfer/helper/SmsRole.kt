package dev.madsens.phonetransfer.helper

import android.app.Activity
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.IBinder
import android.provider.Telephony

/**
 * What Android asks of a default SMS app. The helper holds that role only for
 * the seconds it takes to write the copied messages; Bench then hands it back.
 */
object SmsRole {
  /** A text that arrives meanwhile is saved to the inbox, as the usual app would. */
  class Deliver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
      val first = parts.firstOrNull() ?: return
      val body = parts.joinToString("") { it.displayMessageBody ?: "" }
      context.contentResolver.insert(
        Telephony.Sms.Inbox.CONTENT_URI,
        ContentValues().apply {
          put(Telephony.Sms.ADDRESS, first.displayOriginatingAddress)
          put(Telephony.Sms.BODY, body)
          put(Telephony.Sms.DATE, System.currentTimeMillis())
          put(Telephony.Sms.DATE_SENT, first.timestampMillis)
          put(Telephony.Sms.READ, 0)
          put(Telephony.Sms.SEEN, 0)
        },
      )
    }
  }

  /** Picture messages are left for the usual app to fetch once it has the role back. */
  class WapPush : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = Unit
  }

  class RespondViaMessage : Service() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
      stopSelf(startId)
      return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null
  }

  class Compose : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
      super.onCreate(savedInstanceState)
      finish()
    }
  }
}
