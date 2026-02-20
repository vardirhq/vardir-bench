package com.example.phonetransferhelper

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.ContextCompat.startForegroundService
import com.example.phonetransferhelper.data.DataCounts
import com.example.phonetransferhelper.data.DeviceDiagnostics
import com.example.phonetransferhelper.data.collectCounts
import com.example.phonetransferhelper.data.toJson

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContent { HelperApp() }
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HelperApp() {
  MaterialTheme {
    Scaffold(
      topBar = {
        TopAppBar(title = { Text("Phone Transfer Helper") })
      }
    ) { padding ->
      Column(
        modifier = Modifier
          .padding(padding)
          .fillMaxSize()
          .verticalScroll(rememberScrollState())
          .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
      ) {
        DeviceCard()
        ApiCard()
        ImeiCard()
        PermissionsCard()
        CountsCard()
      }
    }
  }
}

@Composable
private fun DeviceCard() {
  val diag = remember { DeviceDiagnostics.fromSystem() }
  Card(modifier = Modifier.fillMaxWidth()) {
    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
      Text("Device", fontWeight = FontWeight.SemiBold)
      LabeledRow("Model", diag.model)
      LabeledRow("Manufacturer", diag.manufacturer)
      LabeledRow("Android", diag.androidVersion)
      LabeledRow("SDK", diag.sdkInt.toString())
      LabeledRow("Brand", diag.brand)
    }
  }
}

@Composable
private fun ImeiCard() {
  val context = LocalContext.current
  Card(modifier = Modifier.fillMaxWidth()) {
    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Text("IMEI", fontWeight = FontWeight.SemiBold)
      Text(
        "Most devices do not allow apps to read IMEI programmatically. This opens the dialer IMEI screen so a technician can read it.",
        style = MaterialTheme.typography.bodyMedium
      )
      Button(
        onClick = {
          // *#06# => *%2306%23 in tel: URI.
          val intent = Intent(Intent.ACTION_DIAL).apply { data = Uri.parse("tel:*%2306%23") }
          context.startActivity(intent)
        }
      ) {
        Text("Show IMEI (*#06#)")
      }
    }
  }
}

@Composable
private fun ApiCard() {
  val context = LocalContext.current
  Card(modifier = Modifier.fillMaxWidth()) {
    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Text("Desktop connection", fontWeight = FontWeight.SemiBold)
      Text("Starts a foreground service with a local API on 127.0.0.1:${HelperService.PORT}.", style = MaterialTheme.typography.bodyMedium)
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(
          onClick = {
            val intent = Intent(context, HelperService::class.java)
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(context, intent) else context.startService(intent)
          }
        ) {
          Text("Start service")
        }
        Button(
          onClick = {
            context.stopService(Intent(context, HelperService::class.java))
          }
        ) {
          Text("Stop")
        }
      }
    }
  }
}

@Composable
private fun PermissionsCard() {
  val context = LocalContext.current
  val permissions = remember { requiredRuntimePermissions() }
  var grantedMap by remember { mutableStateOf(checkPermissions(context, permissions)) }

  val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
    grantedMap = checkPermissions(context, permissions)
  }

  Card(modifier = Modifier.fillMaxWidth()) {
    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Text("Permissions", fontWeight = FontWeight.SemiBold)
      Text("Grant the permissions needed to read data for transfer.", style = MaterialTheme.typography.bodyMedium)
      Spacer(Modifier.height(4.dp))
      for (p in permissions) {
        val label = permissionLabel(p)
        val granted = grantedMap[p] == true
        LabeledRow(label, if (granted) "Granted" else "Not granted")
      }
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = { launcher.launch(permissions.toTypedArray()) }) {
          Text("Request")
        }
        Button(onClick = {
          val diag = DeviceDiagnostics.fromSystem()
          val counts = collectCounts(context)
          val json = toJson(diag, grantedMap, counts)
          val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
          clipboard.setPrimaryClip(ClipData.newPlainText("phone-transfer-helper", json))
        }) {
          Text("Copy diagnostics")
        }
      }
    }
  }
}

@Composable
private fun CountsCard() {
  val context = LocalContext.current
  var counts by remember { mutableStateOf<DataCounts?>(null) }
  var error by remember { mutableStateOf<String?>(null) }

  LaunchedEffect(Unit) {
    try {
      counts = collectCounts(context)
    } catch (e: Exception) {
      error = e.message ?: e.toString()
    }
  }

  Card(modifier = Modifier.fillMaxWidth()) {
    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
      Text("Data visibility", fontWeight = FontWeight.SemiBold)
      Text("Best-effort counts based on currently granted permissions.", style = MaterialTheme.typography.bodyMedium)
      Spacer(Modifier.height(4.dp))
      if (error != null) {
        Text("Error: $error")
      } else if (counts == null) {
        Text("Checking…")
      } else {
        LabeledRow("Contacts", counts!!.contactsCount?.toString() ?: "—")
        LabeledRow("Images", counts!!.imagesCount?.toString() ?: "—")
        LabeledRow("Videos", counts!!.videosCount?.toString() ?: "—")
        LabeledRow("Audio", counts!!.audioCount?.toString() ?: "—")
        LabeledRow("SMS", counts!!.smsCount?.toString() ?: "—")
      }
    }
  }
}

@Composable
private fun LabeledRow(label: String, value: String) {
  Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
    Text(label, fontWeight = FontWeight.Medium)
    Text(value)
  }
}

private fun requiredRuntimePermissions(): List<String> {
  val list = mutableListOf<String>()
  if (Build.VERSION.SDK_INT >= 33) {
    list += Manifest.permission.POST_NOTIFICATIONS
  }
  list += Manifest.permission.READ_CONTACTS
  list += Manifest.permission.WRITE_CONTACTS
  list += Manifest.permission.READ_SMS
  if (Build.VERSION.SDK_INT >= 33) {
    list += Manifest.permission.READ_MEDIA_IMAGES
    list += Manifest.permission.READ_MEDIA_VIDEO
    list += Manifest.permission.READ_MEDIA_AUDIO
  } else {
    list += Manifest.permission.READ_EXTERNAL_STORAGE
  }
  return list
}

private fun permissionLabel(permission: String): String {
  return when (permission) {
    Manifest.permission.POST_NOTIFICATIONS -> "Notifications"
    Manifest.permission.READ_CONTACTS -> "Contacts"
    Manifest.permission.WRITE_CONTACTS -> "Write contacts"
    Manifest.permission.READ_SMS -> "SMS"
    Manifest.permission.READ_MEDIA_IMAGES -> "Photos"
    Manifest.permission.READ_MEDIA_VIDEO -> "Videos"
    Manifest.permission.READ_MEDIA_AUDIO -> "Music"
    Manifest.permission.READ_EXTERNAL_STORAGE -> "Media"
    else -> permission.substringAfterLast('.')
  }
}

private fun checkPermissions(context: Context, permissions: List<String>): Map<String, Boolean> {
  val out = linkedMapOf<String, Boolean>()
  for (p in permissions) {
    val granted = ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED
    out[p] = granted
  }
  return out
}
