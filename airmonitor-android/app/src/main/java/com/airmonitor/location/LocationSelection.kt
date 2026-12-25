package com.airmonitor.location

// The module has no trustworthy metre accuracy unless it supplies one explicitly.
data class GpsPoint(val latitude: Double, val longitude: Double, val accuracy: Float?, val altitude: Double?)
data class ModuleGps(val status: String, val latitude: Double?, val longitude: Double?,
                     val ageMs: Long?, val altitude: Double? = null, val accuracy: Float? = null,
                     val satellites: Int? = null, val utcMillis: Long? = null)
enum class LocationSource { MODULE, MODULE_LAST_KNOWN, PHONE, NONE }
data class LocationChoice(val point: GpsPoint?, val source: LocationSource)

object LocationSelection {
    const val MODULE_MAX_AGE_MS = 5_000L
    const val MODULE_GRACE_MS = 300_000L
    private fun valid(point: GpsPoint): Boolean = point.latitude.isFinite() && point.longitude.isFinite() &&
        point.latitude in -90.0..90.0 && point.longitude in -180.0..180.0

    fun module(module: ModuleGps?, receivedElapsedMs: Long, nowElapsedMs: Long): GpsPoint? {
        module ?: return null
        val elapsed = nowElapsedMs - receivedElapsedMs
        val age = module.ageMs ?: return null
        if (module.status != "LIVE" || elapsed < 0 || age !in 0 until MODULE_MAX_AGE_MS ||
            elapsed >= MODULE_MAX_AGE_MS - age) return null
        val point = GpsPoint(module.latitude ?: return null, module.longitude ?: return null,
            module.accuracy?.takeIf { it.isFinite() && it >= 0 }, module.altitude?.takeIf { it.isFinite() })
        return point.takeIf(::valid)
    }

    fun ageMs(module: ModuleGps?, receivedElapsedMs: Long, nowElapsedMs: Long): Long? {
        val age = module?.ageMs ?: return null
        val elapsed = nowElapsedMs - receivedElapsedMs
        if (age < 0 || elapsed < 0 || age > Long.MAX_VALUE - elapsed) return null
        return age + elapsed
    }

    fun recentModule(module: ModuleGps?, receivedElapsedMs: Long, nowElapsedMs: Long): GpsPoint? {
        if (module?.status !in listOf("LIVE", "LAST_KNOWN")) return null
        val age = ageMs(module, receivedElapsedMs, nowElapsedMs) ?: return null
        if (age >= MODULE_GRACE_MS) return null
        return module?.let { GpsPoint(it.latitude ?: return null, it.longitude ?: return null,
            it.accuracy?.takeIf { v -> v.isFinite() && v >= 0 }, it.altitude?.takeIf { v -> v.isFinite() }) }?.takeIf(::valid)
    }

    fun measuredAt(choice: LocationChoice, module: ModuleGps?, phoneTimeMs: Long, elapsedSinceReceptionMs: Long = 0, deviceTimeMs: Long? = null): Long {
        // Firmware timestamp marks the actual sensor sample; do not replace it with reception time.
        if (deviceTimeMs != null) return deviceTimeMs
        if (choice.source !in listOf(LocationSource.MODULE, LocationSource.MODULE_LAST_KNOWN)) return phoneTimeMs
        val utc = module?.utcMillis ?: return phoneTimeMs
        // Advance the last GPS UTC anchor using the monotonic clock, never freeze measurement time.
        return if (elapsedSinceReceptionMs >= 0 && elapsedSinceReceptionMs < MODULE_GRACE_MS) utc + elapsedSinceReceptionMs else phoneTimeMs
    }

    // Phone points have already passed LocationHelper's monotonic freshness check.
    fun choose(module: ModuleGps?, receivedElapsedMs: Long, nowElapsedMs: Long, phone: GpsPoint?): LocationChoice {
        module(module, receivedElapsedMs, nowElapsedMs)?.let { return LocationChoice(it, LocationSource.MODULE) }
        recentModule(module, receivedElapsedMs, nowElapsedMs)?.let { return LocationChoice(it, LocationSource.MODULE_LAST_KNOWN) }
        phone?.takeIf(::valid)?.let { return LocationChoice(it, LocationSource.PHONE) }
        return LocationChoice(null, LocationSource.NONE)
    }
}

// Retain only a fix that this session actually validated, keyed by device ID.
// SEARCHING packets never reset the five-minute deadline. No persistence across reconnects.
class GpsGraceCache {
    private var deviceId: String? = null
    private var last: ModuleGps? = null
    private var receivedMs: Long = 0
    @Synchronized fun reset() { deviceId = null; last = null; receivedMs = 0 }
    @Synchronized fun update(id: String, gps: ModuleGps?, nowMs: Long): ModuleGps? {
        if (deviceId != id) { reset(); deviceId = id }
        if (LocationSelection.module(gps, nowMs, nowMs) != null) {
            last = gps; receivedMs = nowMs
            return gps
        }
        val unavailable = gps?.copy(status = "SEARCHING", latitude = null, longitude = null, utcMillis = null)
        val cached = last ?: return unavailable
        val age = LocationSelection.ageMs(cached, receivedMs, nowMs) ?: return unavailable
        if (age >= LocationSelection.MODULE_GRACE_MS) { last = null; return unavailable }
        val elapsed = nowMs - receivedMs
        return cached.copy(status = "LAST_KNOWN", ageMs = age,
            satellites = gps?.satellites, utcMillis = cached.utcMillis?.plus(elapsed))
    }
}
