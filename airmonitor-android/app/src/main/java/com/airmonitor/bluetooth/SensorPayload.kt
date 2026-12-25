package com.airmonitor.bluetooth

import com.airmonitor.location.ModuleGps
import org.json.JSONObject

data class SensorReading(val deviceId: String, val temperature: Double?, val humidity: Double?, val mq135Raw: Int,
                         val gps: ModuleGps? = null, val receivedElapsedMs: Long = 0,
                         val deviceTimeMillis: Long? = null, val clockSource: String? = null)

object SensorPayload {
    private fun number(o: JSONObject, key: String): Double? = (o.opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() }
    private fun age(o: JSONObject, key: String): Long? = number(o, key)?.takeIf {
        it >= 0 && it <= 4_294_967_295.0 && it % 1.0 == 0.0
    }?.toLong()
    private fun utc(o: JSONObject, key: String = "utc"): Long? = try {
        val text = o.opt(key) as? String
        // Explicit UTC, plausible GNSS calendar; never silently use a timezone-free value.
        if (text == null || !text.endsWith("Z")) null else java.time.Instant.parse(text).toEpochMilli()
            .takeIf { it in 1_577_836_800_000L..4_102_444_799_999L }
    } catch (_: Exception) { null }
    fun parse(json: String, receivedElapsedMs: Long): SensorReading {
        val o = JSONObject(json)
        val nested = o.optJSONObject("gps")
        val gpsObject = nested ?: o.takeIf { it.has("gps_status") }
        val gps = gpsObject?.let { g ->
            ModuleGps(g.optString(if (nested != null) "status" else "gps_status", "SEARCHING"),
                number(g, "latitude"), number(g, "longitude"), age(g, if (nested != null) "age_ms" else "gps_age_ms"),
                number(g, "altitude_m"), number(g, "gps_accuracy_m")?.takeIf { it >= 0 && it <= Float.MAX_VALUE }?.toFloat(),
                number(g, "satellites")?.takeIf { it in 0.0..999.0 && it % 1.0 == 0.0 }?.toInt(), utc(g))
        }
        return SensorReading(o.optString("device_id", "ESP32-001"), number(o, "temperature"),
            number(o, "humidity"), o.optInt("mq135_raw", 0), gps, receivedElapsedMs,
            if (o.optString("clock_source") in listOf("GPS_SYNCED", "GPS_HOLDOVER")) utc(o, "measured_at") else null,
            o.optString("clock_source").takeIf { it.isNotBlank() })
    }
}

// Assemble newline-framed GPS JSON across notifications (including ATT MTU 23).
// Old firmware sending one complete JSON without a newline remains supported.
class BleJsonFrames {
    private val pending = StringBuilder()
    private var lastReceivedMs: Long? = null
    @Synchronized fun reset() { pending.clear(); lastReceivedMs = null }
    @Synchronized fun append(bytes: ByteArray, nowMs: Long): List<String> {
        val previous = lastReceivedMs
        if (previous != null && (nowMs < previous || nowMs - previous >= 5_000)) pending.clear()
        lastReceivedMs = nowMs
        val result = mutableListOf<String>()
        for (byte in bytes) {
            val c = (byte.toInt() and 255).toChar()
            if (c == '\n') {
                if (pending.isNotBlank()) result += pending.toString().trim()
                pending.clear()
            } else if (c != '\r') {
                if (pending.length >= 2048) { pending.clear(); throw IllegalArgumentException("BLE JSON too large") }
                pending.append(c)
            }
        }
        // Try unframed legacy objects only when they are complete, including nested objects.
        val candidate = pending.toString().trim()
        if (candidate.startsWith("{") && candidate.endsWith("}")) {
            try { JSONObject(candidate); result += candidate; pending.clear() } catch (_: Exception) { }
        }
        return result
    }
}
