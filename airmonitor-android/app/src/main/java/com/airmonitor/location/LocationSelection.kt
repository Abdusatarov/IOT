package com.airmonitor.location

// The module has no trustworthy metre accuracy unless it supplies one explicitly.
data class GpsPoint(val latitude: Double, val longitude: Double, val accuracy: Float?, val altitude: Double?)
data class ModuleGps(val status: String, val latitude: Double?, val longitude: Double?,
                     val ageMs: Long?, val altitude: Double? = null, val accuracy: Float? = null,
                     val satellites: Int? = null, val utcMillis: Long? = null)
enum class LocationSource { MODULE, PHONE, NONE }
data class LocationChoice(val point: GpsPoint?, val source: LocationSource)

object LocationSelection {
    const val MODULE_MAX_AGE_MS = 5_000L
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

    fun measuredAt(choice: LocationChoice, module: ModuleGps?, phoneTimeMs: Long): Long =
        if (choice.source == LocationSource.MODULE) module?.utcMillis ?: phoneTimeMs else phoneTimeMs

    // Phone points have already passed LocationHelper's monotonic freshness check.
    fun choose(module: ModuleGps?, receivedElapsedMs: Long, nowElapsedMs: Long, phone: GpsPoint?): LocationChoice {
        module(module, receivedElapsedMs, nowElapsedMs)?.let { return LocationChoice(it, LocationSource.MODULE) }
        phone?.takeIf(::valid)?.let { return LocationChoice(it, LocationSource.PHONE) }
        return LocationChoice(null, LocationSource.NONE)
    }
}
