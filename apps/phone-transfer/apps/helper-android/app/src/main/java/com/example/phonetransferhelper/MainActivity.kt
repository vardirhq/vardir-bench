package dev.madsens.phonetransfer.helper

import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.ContextCompat.startForegroundService
import dev.madsens.phonetransfer.helper.data.BatteryDiagnostic
import dev.madsens.phonetransfer.helper.data.BatteryDiagnosticStatus
import dev.madsens.phonetransfer.helper.data.ChargingDiagnostic
import dev.madsens.phonetransfer.helper.data.ChargingDiagnosticStatus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.sin

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    setContent { HelperApp(this) }
  }
}

@Composable
private fun HelperApp(activity: ComponentActivity) {
  val context = androidx.compose.ui.platform.LocalContext.current
  var ready by remember { mutableStateOf(false) }
  var usbConnected by remember { mutableStateOf(false) }
  var permissionsReady by remember { mutableStateOf(false) }
  var batteryDiag by remember { mutableStateOf(BatteryDiagnostic.tick(context)) }
  var chargingDiag by remember { mutableStateOf(ChargingDiagnostic.tick(context)) }
  var frameTick by remember { mutableStateOf(0) }
  var stressNonce by remember { mutableStateOf(0L) }
  val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { _ -> }

  LaunchedEffect(Unit) {
    val intent = Intent(context, HelperService::class.java)
    if (Build.VERSION.SDK_INT >= 26) startForegroundService(context, intent) else context.startService(intent)

    while (true) {
      ready = isDesktopSessionReady()
      usbConnected = isUsbCableConnected(context)
      permissionsReady = areRequiredPermissionsGranted(context)
      batteryDiag = BatteryDiagnostic.tick(context)
      chargingDiag = ChargingDiagnostic.tick(context, ready)
      delay(1000)
    }
  }

  val batteryTestMode = batteryDiag.phase != "idle"
  val chargingTestMode = chargingDiag.phase != "idle" && !batteryTestMode
  val batteryDrainMode = batteryDiag.phase == "draining"

  DisposableEffect(batteryDrainMode) {
    val previous = activity.window.attributes.screenBrightness
    val lp = activity.window.attributes
    lp.screenBrightness = if (batteryDrainMode) 1f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
    activity.window.attributes = lp
    val pm = context.getSystemService(PowerManager::class.java)
    val wl = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PhoneTransfer:BatteryDiagnostic")
    if (batteryDrainMode) {
      runCatching {
        wl?.setReferenceCounted(false)
        wl?.acquire()
      }
    }
    onDispose {
      val reset = activity.window.attributes
      reset.screenBrightness = previous
      activity.window.attributes = reset
      runCatching {
        if (wl?.isHeld == true) wl.release()
      }
    }
  }

  LaunchedEffect(batteryDrainMode, batteryDiag.phase) {
    if (!batteryDrainMode) {
      frameTick = 0
      stressNonce = 0L
      return@LaunchedEffect
    }
    val loopDelayMs = 8L
    val workerCount = Runtime.getRuntime().availableProcessors().coerceIn(4, 8)
    val roundsPerWorker = 3_000_000
    while (true) {
      val x = withContext(Dispatchers.Default) {
        coroutineScope {
          (0 until workerCount).map { workerIdx ->
            async {
              var y = System.nanoTime() xor (workerIdx.toLong() shl 11)
              repeat(roundsPerWorker) {
                y = y * 6364136223846793005L + 1442695040888963407L
                y = y xor (y ushr 17)
                y = y xor (y shl 9)
              }
              // Extra memory churn to raise sustained package power draw.
              val block = ByteArray(256 * 1024)
              var z = y
              var i = 0
              while (i < block.size) {
                z = z * 2862933555777941757L + 3037000493L
                block[i] = (z and 0xFF).toByte()
                i += 1
              }
              z = z xor block[(workerIdx * 131) % block.size].toLong()
              y = z
              y
            }
          }.awaitAll().fold(-7046029254386353131L) { acc, v -> (acc xor v) * 1099511628211L }
        }
      }
      stressNonce = x
      frameTick = (frameTick + 1) % 10_000
      delay(loopDelayMs)
    }
  }

  if (batteryTestMode) {
    BatteryDiagnosticView(diag = batteryDiag, usbConnected = usbConnected, frameTick = frameTick, stressNonce = stressNonce)
  } else if (chargingTestMode) {
    ChargingDiagnosticView(diag = chargingDiag)
  } else {
    TransferReadyView(
      ready = ready,
      usbConnected = usbConnected,
      permissionsReady = permissionsReady,
      onGrantPermissions = {
        val missing = requiredPermissionsForSdk().filter {
          ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) permissionLauncher.launch(missing.toTypedArray())
      }
    )
  }
}

@Composable
private fun ChargingDiagnosticView(diag: ChargingDiagnosticStatus) {
  val phaseLabel = when (diag.phase) {
    "await_unplug_computer" -> "Unplug from computer"
    "await_wall_charger" -> "Connect wall charger"
    "wall_charging_countdown" -> "Wall charging in progress"
    "await_unplug_wall" -> "Unplug from wall charger"
    "await_reconnect_computer" -> "Reconnect to computer"
    "completed" -> "Complete"
    else -> "Charging diagnostic"
  }
  MaterialTheme {
    Box(
      modifier = Modifier
        .fillMaxSize()
        .background(
          Brush.linearGradient(
            listOf(Color(0xFFEFF6FF), Color(0xFFE0F2FE), Color(0xFFF8FAFC))
          )
        )
        .padding(22.dp),
      contentAlignment = Alignment.Center
    ) {
      Surface(
        modifier = Modifier
          .fillMaxWidth()
          .widthIn(max = 560.dp),
        shape = RoundedCornerShape(28.dp),
        color = Color.White.copy(alpha = 0.92f),
        tonalElevation = 6.dp,
        shadowElevation = 12.dp
      ) {
        Column(
          modifier = Modifier.padding(horizontal = 22.dp, vertical = 20.dp),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          Text(
            text = "CHARGING DIAGNOSTIC",
            style = MaterialTheme.typography.labelLarge,
            color = Color(0xFF075985),
            fontWeight = FontWeight.Bold
          )
          Text(
            text = phaseLabel,
            style = MaterialTheme.typography.headlineSmall,
            color = Color(0xFF0C4A6E),
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center
          )
          if (diag.phase == "wall_charging_countdown") {
            Text(
              text = "${diag.remainingSeconds}s remaining",
              style = MaterialTheme.typography.displaySmall,
              color = Color(0xFF0C4A6E),
              fontWeight = FontWeight.Bold
            )
          }
          Text(
            text = diag.instruction,
            style = MaterialTheme.typography.bodyMedium,
            color = Color(0xFF1E3A8A),
            textAlign = TextAlign.Center
          )
          Text(
            text = "Keep this app open. No taps needed.",
            style = MaterialTheme.typography.labelMedium,
            color = Color(0xFF334155)
          )
        }
      }
    }
  }
}

@Composable
private fun TransferReadyView(
  ready: Boolean,
  usbConnected: Boolean,
  permissionsReady: Boolean,
  onGrantPermissions: () -> Unit
) {
  val actionNow = when {
    ready -> "Keep this screen open and continue on desktop."
    !usbConnected -> "Connect USB to this computer and keep phone unlocked."
    usbConnected && !permissionsReady -> "Tap Grant permissions, then return here."
    else -> "Wait for desktop to finish connecting."
  }
  val supportHint = when {
    !ready && usbConnected -> "If desktop asked for a wall-charger check, keep this screen open on the charger for about 60 seconds, then reconnect to desktop USB."
    else -> "Do not close this app while diagnostics or transfer is running."
  }
  val transition = rememberInfiniteTransition(label = "statusPulse")
  val pulseScale by transition.animateFloat(
    initialValue = 0.92f,
    targetValue = 1.08f,
    animationSpec = infiniteRepeatable(
      animation = tween(durationMillis = 1200, easing = FastOutSlowInEasing),
      repeatMode = RepeatMode.Reverse
    ),
    label = "pulseScale"
  )
  val pulseAlpha by transition.animateFloat(
    initialValue = 0.35f,
    targetValue = 1f,
    animationSpec = infiniteRepeatable(
      animation = tween(durationMillis = 1200, easing = FastOutSlowInEasing),
      repeatMode = RepeatMode.Reverse
    ),
    label = "pulseAlpha"
  )

  val background = if (ready) {
    Brush.linearGradient(listOf(Color(0xFFE8FFF2), Color(0xFFDDF4FF), Color(0xFFF6F9FF)))
  } else {
    Brush.linearGradient(listOf(Color(0xFFF2F6FF), Color(0xFFEAEFFE), Color(0xFFF7F8FC)))
  }
  val statusColor = when {
    ready -> Color(0xFF139A54)
    usbConnected && !permissionsReady -> Color(0xFFB45309)
    usbConnected -> Color(0xFF16A34A)
    else -> Color(0xFF6B7280)
  }

  MaterialTheme {
    Box(
      modifier = Modifier
        .fillMaxSize()
        .background(background)
        .padding(24.dp),
      contentAlignment = Alignment.Center
    ) {
      Surface(
        modifier = Modifier
          .fillMaxWidth()
          .widthIn(max = 420.dp),
        shape = RoundedCornerShape(28.dp),
        color = Color.White.copy(alpha = 0.92f),
        tonalElevation = 6.dp,
        shadowElevation = 12.dp
      ) {
        Column(
          modifier = Modifier.padding(horizontal = 28.dp, vertical = 34.dp),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
          Box(
            modifier = Modifier
              .size(18.dp)
              .scale(pulseScale)
              .alpha(pulseAlpha)
              .background(statusColor, CircleShape)
          )

          Text(
            text = when {
              ready -> "Ready"
              usbConnected && !permissionsReady -> "Permissions needed"
              usbConnected -> "Connected"
              else -> "Connecting..."
            },
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.SemiBold
          )

          Text(
            text = when {
              ready -> "Desktop connection is active. Leave this screen open."
              usbConnected && !permissionsReady -> "Grant required permissions, then keep this screen open."
              usbConnected -> "USB cable detected. Keep this screen open."
              else -> "Connect a USB cable, then open desktop app."
            },
            style = MaterialTheme.typography.bodyMedium,
            color = Color(0xFF4B5563),
            textAlign = TextAlign.Center
          )
          Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = Color(0xFFF8FAFC)
          ) {
            Column(
              modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
              verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
              Text(
                text = "Action now",
                style = MaterialTheme.typography.labelLarge,
                color = Color(0xFF334155),
                fontWeight = FontWeight.SemiBold
              )
              Text(
                text = actionNow,
                style = MaterialTheme.typography.bodyMedium,
                color = Color(0xFF0F172A)
              )
              Text(
                text = supportHint,
                style = MaterialTheme.typography.bodySmall,
                color = Color(0xFF475569)
              )
            }
          }

          Text(
            text = "Portlune Helper",
            style = MaterialTheme.typography.labelMedium,
            color = Color(0xFF9CA3AF)
          )

          if (!permissionsReady) {
            Button(onClick = onGrantPermissions) {
              Text("Grant permissions")
            }
          }
        }
      }
    }
  }
}

@Composable
private fun BatteryDiagnosticView(
  diag: BatteryDiagnosticStatus,
  usbConnected: Boolean,
  frameTick: Int,
  stressNonce: Long
) {
  val actionNow = when (diag.phase) {
    "await_disconnect" -> "Unplug USB now to start active drain."
    "draining" -> "Keep this screen open. Use the phone normally until target drop is reached."
    "completed" -> if (usbConnected) "Done. Continue on desktop." else "Reconnect USB to desktop now."
    else -> "Start battery diagnostic from desktop."
  }

  val transition = rememberInfiniteTransition(label = "batteryDiag")
  val halo1 by transition.animateFloat(
    initialValue = 0.9f,
    targetValue = 1.2f,
    animationSpec = infiniteRepeatable(animation = tween(900, easing = FastOutSlowInEasing), repeatMode = RepeatMode.Reverse),
    label = "halo1"
  )
  val halo2 by transition.animateFloat(
    initialValue = 0.85f,
    targetValue = 1.18f,
    animationSpec = infiniteRepeatable(animation = tween(600, easing = LinearEasing), repeatMode = RepeatMode.Reverse),
    label = "halo2"
  )
  val sweep by transition.animateFloat(
    initialValue = 0f,
    targetValue = 1f,
    animationSpec = infiniteRepeatable(animation = tween(1200, easing = LinearEasing), repeatMode = RepeatMode.Restart),
    label = "sweep"
  )

  val batteryText = diag.currentBatteryPct?.let { "$it%" } ?: "--"
  val phaseLabel = when (diag.phase) {
    "await_disconnect" -> "Disconnect USB to start drain"
    "draining" -> "Battery drain test running"
    "completed" -> if (usbConnected) "Complete - report ready" else "Reconnect USB for report"
    else -> "Battery diagnostic"
  }
  val progress = (diag.dropPct.toFloat() / diag.targetDropPct.toFloat()).coerceIn(0f, 1f)
  val activityLevel = if (diag.phase == "draining") "MAX+" else if (diag.phase == "completed") "HOLD" else "ARMED"
  val nowMs = System.currentTimeMillis()
  val startTimeLabel = formatStartTime(diag.startedAtMs)
  val etaLabel = estimateEtaLabel(diag, nowMs)

  MaterialTheme {
    Box(
      modifier = Modifier
        .fillMaxSize()
        .background(
          Brush.linearGradient(
            listOf(
              if (diag.phase == "draining") Color(0xFFFFFFFF) else Color(0xFFFFF3D6),
              if (diag.phase == "draining") Color(0xFFFFF9E8) else Color(0xFFFFE4BA),
              if (diag.phase == "draining") Color(0xFFFFF3CF) else Color(0xFFFFF8E7)
            )
          )
        )
        .padding(22.dp),
      contentAlignment = Alignment.Center
    ) {
      Column(
        modifier = Modifier
          .fillMaxWidth()
          .widthIn(max = 560.dp)
          .background(Color.White.copy(alpha = 0.08f), RoundedCornerShape(28.dp))
          .padding(horizontal = 18.dp, vertical = 18.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp)
      ) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween
        ) {
          Text(
            text = "BATTERY DIAGNOSTIC",
            style = MaterialTheme.typography.labelLarge,
            color = Color(0xFF7C2D12),
            fontWeight = FontWeight.Bold
          )
          Text(
            text = "MODE $activityLevel",
            style = MaterialTheme.typography.labelLarge,
            color = Color(0xFF9A3412),
            fontWeight = FontWeight.Bold
          )
        }

        Box(modifier = Modifier.size(164.dp), contentAlignment = Alignment.Center) {
          Box(
            modifier = Modifier
              .size(146.dp)
              .scale(halo1)
              .alpha(0.22f)
              .background(Color(0xFFEA580C), CircleShape)
          )
          Box(
            modifier = Modifier
              .size(124.dp)
              .scale(halo2)
              .alpha(0.36f)
              .background(Color(0xFFF97316), CircleShape)
          )
          Box(
            modifier = Modifier
              .size(92.dp)
              .background(Color(0xFFFFEDD5), CircleShape),
            contentAlignment = Alignment.Center
          ) {
            Text(
              text = batteryText,
              style = MaterialTheme.typography.headlineMedium,
              fontWeight = FontWeight.Bold,
              color = Color(0xFF7C2D12)
            )
          }
        }

        Text(
          text = phaseLabel,
          style = MaterialTheme.typography.titleMedium,
          fontWeight = FontWeight.SemiBold,
          color = Color(0xFF7C2D12),
          textAlign = TextAlign.Center
        )

        Text(
          text = "Drop ${diag.dropPct}% / ${diag.targetDropPct}% target",
          style = MaterialTheme.typography.bodyMedium,
          color = Color(0xFF7C2D12),
          fontWeight = FontWeight.SemiBold
        )
        Text(
          text = "Start: $startTimeLabel",
          style = MaterialTheme.typography.labelMedium,
          color = Color(0xFF9A3412),
          textAlign = TextAlign.Center
        )
        Text(
          text = "ETA: $etaLabel",
          style = MaterialTheme.typography.labelMedium,
          color = Color(0xFF9A3412),
          textAlign = TextAlign.Center
        )

        Box(
          modifier = Modifier
            .fillMaxWidth()
            .height(12.dp)
            .background(Color(0xFFFED7AA), RoundedCornerShape(99.dp))
        ) {
          Box(
            modifier = Modifier
              .fillMaxWidth(progress.coerceAtLeast(0.03f))
              .height(12.dp)
              .background(Brush.horizontalGradient(listOf(Color(0xFFEA580C), Color(0xFFFB923C))), RoundedCornerShape(99.dp))
          )
        }

        if (diag.phase == "draining") {
          repeat(3) { lane ->
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
              repeat(24) { idx ->
                val phaseOffset = lane * 9 + idx * 4
                val amp = 8 + ((sin((frameTick + phaseOffset) * 0.42) + 1.0) * (10.0 + lane * 2.0)).toInt()
                Box(
                  modifier = Modifier
                    .weight(1f)
                    .height(amp.dp)
                    .alpha((0.28f + (sweep * 0.7f)).coerceIn(0.2f, 1f))
                    .background(if (lane % 2 == 0) Color(0xFFFB923C) else Color(0xFFEA580C), RoundedCornerShape(4.dp))
                )
              }
            }
          }
        }

        Text(
          text = diag.instruction,
          style = MaterialTheme.typography.bodySmall,
          color = Color(0xFF7C2D12),
          textAlign = TextAlign.Center
        )
        Surface(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(14.dp),
          color = Color(0xFFFFEDD5)
        ) {
          Column(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
          ) {
            Text(
              text = "Action now",
              style = MaterialTheme.typography.labelLarge,
              color = Color(0xFF7C2D12),
              fontWeight = FontWeight.SemiBold
            )
            Text(
              text = actionNow,
              style = MaterialTheme.typography.bodyMedium,
              color = Color(0xFF7C2D12)
            )
          }
        }
        Text(
          text = "Max brightness forced while this mode is active.",
          style = MaterialTheme.typography.labelMedium,
          color = Color(0xFF9A3412),
          textAlign = TextAlign.Center
        )
        Text(
          text = if (diag.phase == "draining")
            "High-drain workload is active to speed up confidence in battery-health estimation."
          else if (diag.phase == "await_disconnect")
            "Drain workload is paused until USB is disconnected."
          else if (diag.phase == "completed")
            "Target drop reached. Reconnect USB so desktop can fetch final results."
          else
            "Keep this screen open while desktop diagnostics are running.",
          style = MaterialTheme.typography.labelSmall,
          color = Color(0xFF9A3412),
          textAlign = TextAlign.Center
        )
        Text(
          text = "Pulse ${stressNonce.toString(16).takeLast(4)} • Tick $frameTick",
          style = MaterialTheme.typography.labelSmall,
          color = Color(0xFFB45309),
          textAlign = TextAlign.Center
        )
      }
      Surface(
        modifier = Modifier
          .align(Alignment.BottomCenter)
          .padding(top = 24.dp),
        shape = RoundedCornerShape(999.dp),
        color = Color.White.copy(alpha = 0.24f)
      ) {
        Text(
          text = if (diag.phase == "draining") "HIGH DRAIN ACTIVE" else "DIAGNOSTIC MODE ACTIVE",
          modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
          style = MaterialTheme.typography.labelMedium,
          color = Color(0xFF7C2D12),
          fontWeight = FontWeight.Bold
        )
      }
    }
  }
}

private fun requiredPermissionsForSdk(): List<String> {
  val base = mutableListOf(
    android.Manifest.permission.READ_CONTACTS,
    android.Manifest.permission.WRITE_CONTACTS,
    android.Manifest.permission.READ_SMS
  )
  if (Build.VERSION.SDK_INT >= 33) {
    base += android.Manifest.permission.READ_MEDIA_IMAGES
    base += android.Manifest.permission.READ_MEDIA_VIDEO
    base += android.Manifest.permission.READ_MEDIA_AUDIO
  } else {
    base += android.Manifest.permission.READ_EXTERNAL_STORAGE
  }
  return base
}

private fun areRequiredPermissionsGranted(context: android.content.Context): Boolean {
  return requiredPermissionsForSdk().all { perm ->
    ContextCompat.checkSelfPermission(context, perm) == PackageManager.PERMISSION_GRANTED
  }
}

private fun isUsbCableConnected(context: android.content.Context): Boolean {
  val usbIntent = context.registerReceiver(null, IntentFilter("android.hardware.usb.action.USB_STATE"))
  val usbByState = if (usbIntent?.hasExtra("connected") == true) {
    usbIntent.getBooleanExtra("connected", false)
  } else {
    false
  }

  val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
  val plugged = batteryIntent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
  val wiredByBattery =
    (plugged and BatteryManager.BATTERY_PLUGGED_USB) != 0 ||
      (plugged and BatteryManager.BATTERY_PLUGGED_AC) != 0 ||
      (plugged and BatteryManager.BATTERY_PLUGGED_DOCK) != 0

  return usbByState || wiredByBattery
}

private suspend fun isDesktopSessionReady(): Boolean {
  return withContext(Dispatchers.IO) {
    try {
      val conn = (URL("http://127.0.0.1:${HelperService.PORT}/v1/session").openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 500
        readTimeout = 500
      }
      try {
        if (conn.responseCode != 200) return@withContext false
        val text = runCatching { conn.inputStream.bufferedReader().use { it.readText() } }.getOrDefault("")
        if (text.isBlank()) return@withContext false
        JSONObject(text).optBoolean("connected", false)
      } finally {
        conn.disconnect()
      }
    } catch (_: Exception) {
      false
    }
  }
}

private fun formatStartTime(startedAtMs: Long?): String {
  if (startedAtMs == null || startedAtMs <= 0L) return "—"
  val fmt = SimpleDateFormat("MMM d, h:mm:ss a", Locale.getDefault())
  return fmt.format(Date(startedAtMs))
}

private fun estimateEtaLabel(diag: BatteryDiagnosticStatus, nowMs: Long): String {
  if (diag.phase == "completed") return "Complete"
  if (diag.phase == "await_disconnect") return "Starts after USB disconnect"
  val startedAt = diag.startedAtMs ?: return "Estimating…"
  if (diag.phase != "draining") return "Estimating…"
  val elapsedMs = (nowMs - startedAt).coerceAtLeast(1L)
  val remainingDrop = (diag.targetDropPct - diag.dropPct).coerceAtLeast(0)
  if (remainingDrop <= 0) return "Under 1 min"

  val ratePctPerHour = if (diag.dropPct > 0) {
    diag.dropPct.toDouble() * 3_600_000.0 / elapsedMs.toDouble()
  } else {
    // Use a fallback until first percentage point drops.
    6.0
  }
  if (ratePctPerHour <= 0.01) return "Estimating…"
  val etaHours = remainingDrop.toDouble() / ratePctPerHour
  val etaMs = (etaHours * 3_600_000.0).toLong().coerceAtLeast(0L)
  return formatDuration(etaMs)
}

private fun formatDuration(durationMs: Long): String {
  val totalMin = (durationMs / 60_000L).coerceAtLeast(0L)
  if (totalMin <= 1L) return "Under 1 min"
  val hr = totalMin / 60L
  val min = totalMin % 60L
  return if (hr <= 0L) "${min}m" else "${hr}h ${min}m"
}
