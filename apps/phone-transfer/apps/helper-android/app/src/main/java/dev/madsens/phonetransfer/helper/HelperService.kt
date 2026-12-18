package dev.madsens.phonetransfer.helper

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper

/**
 * Runs while Bench copies contacts and messages. Bench starts it over adb with
 * a fresh token for this session:
 *
 *   am start-foreground-service -n <pkg>/.HelperService --es token <token>
 *
 * It stops itself when Bench says goodbye, or after ten quiet minutes if Bench
 * never does (a cable pulled mid-way). Bench uninstalls the helper afterwards.
 */
class HelperService : Service() {
  private var server: Server? = null
  private val main = Handler(Looper.getMainLooper())
  private val idle = Runnable { stopSelf() }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val token = intent?.getStringExtra("token")
    if (token == null || token.length < 32) {
      stopSelf()
      return START_NOT_STICKY
    }
    startForeground(NOTIFICATION_ID, notification())
    val running = server
    if (running == null) {
      server = Server(applicationContext, token, ::touched, ::finished).also { it.start() }
    } else {
      running.token = token
    }
    touched()
    return START_NOT_STICKY
  }

  private fun touched() {
    main.removeCallbacks(idle)
    main.postDelayed(idle, IDLE_MS)
  }

  private fun finished() {
    main.post { stopSelf() }
  }

  override fun onDestroy() {
    main.removeCallbacks(idle)
    server?.stop()
    server = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  @Suppress("DEPRECATION")
  private fun notification(): Notification {
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      val nm = getSystemService(NotificationManager::class.java)
      nm.createNotificationChannel(
        NotificationChannel(CHANNEL, "Copying to a new phone", NotificationManager.IMPORTANCE_LOW)
      )
      Notification.Builder(this, CHANNEL)
    } else {
      Notification.Builder(this)
    }
    return builder
      .setContentTitle("Copying contacts and messages")
      .setContentText("Keep the cable connected. This helper removes itself when done.")
      .setSmallIcon(android.R.drawable.stat_notify_sync)
      .setOngoing(true)
      .build()
  }

  companion object {
    private const val CHANNEL = "bench-helper"
    private const val NOTIFICATION_ID = 1
    private const val IDLE_MS = 10 * 60 * 1000L
  }
}
