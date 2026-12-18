package dev.madsens.phonetransfer.helper.data

import org.json.JSONObject

fun toJson(
  device: DeviceDiagnostics,
  permissions: Map<String, Boolean>,
  counts: DataCounts
): String {
  val root = JSONObject()
  root.put("app", JSONObject().apply { put("name", "phone-transfer-helper") })
  root.put(
    "device",
    JSONObject().apply {
      put("manufacturer", device.manufacturer)
      put("brand", device.brand)
      put("model", device.model)
      put("androidVersion", device.androidVersion)
      put("sdkInt", device.sdkInt)
    }
  )
  root.put(
    "permissions",
    JSONObject().apply {
      for ((k, v) in permissions) put(k, v)
    }
  )
  root.put(
    "counts",
    JSONObject().apply {
      put("contacts", counts.contactsCount)
      put("images", counts.imagesCount)
      put("videos", counts.videosCount)
      put("audio", counts.audioCount)
      put("sms", counts.smsCount)
    }
  )
  return root.toString(2)
}

