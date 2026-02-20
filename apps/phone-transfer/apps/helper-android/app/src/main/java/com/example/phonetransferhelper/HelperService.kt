package com.example.phonetransferhelper

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat

class HelperService : Service() {
  private var server: LocalHttpServer? = null

  override fun onCreate() {
    super.onCreate()
    Log.i(TAG, "HelperService starting…")
    startForeground(NOTIF_ID, buildNotification())
    server = LocalHttpServer(applicationContext).also { it.start() }
    Log.i(TAG, "HelperService started. HTTP on 127.0.0.1:${PORT}")
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Keep running unless explicitly stopped.
    return START_STICKY
  }

  override fun onDestroy() {
    Log.i(TAG, "HelperService stopping…")
    server?.stop()
    server = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun buildNotification(): Notification {
    val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "Phone Transfer Helper",
        NotificationManager.IMPORTANCE_LOW
      )
      nm.createNotificationChannel(channel)
    }

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("Phone Transfer Helper")
      .setContentText("Ready for desktop connection")
      .setSmallIcon(android.R.drawable.stat_sys_upload)
      .setOngoing(true)
      .build()
  }

  companion object {
    const val PORT = 27183
    private const val CHANNEL_ID = "phone_transfer_helper"
    private const val NOTIF_ID = 27183
    private const val TAG = "PhoneTransferHelper"
  }
}
