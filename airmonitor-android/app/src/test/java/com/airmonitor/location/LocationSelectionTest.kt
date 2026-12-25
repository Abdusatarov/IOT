package com.airmonitor.location

import org.junit.Assert.*
import org.junit.Test

class LocationSelectionTest {
    private val phone = GpsPoint(44.0, 77.0, 8f, 500.0)
    private val live = ModuleGps("LIVE", 43.0, 76.0, 100, 700.0, null, 6, 1_798_761_600_000L)
    private fun choose(gps: ModuleGps? = live, elapsed: Long = 0, phonePoint: GpsPoint? = phone) =
        LocationSelection.choose(gps, 1000, 1000 + elapsed, phonePoint)

    @Test fun moduleTakesPriorityWithItsOwnAltitudeAndUnknownAccuracy() {
        val choice = choose()
        assertEquals(LocationSource.MODULE, choice.source)
        assertEquals(43.0, choice.point!!.latitude, 0.0)
        assertEquals(700.0, choice.point!!.altitude!!, 0.0)
        assertNull(choice.point!!.accuracy)
    }
    @Test fun searchingMissingAndLastKnownFallBackToPhone() {
        for (gps in listOf(null, live.copy(status="SEARCHING"))) {
            val choice = choose(gps)
            assertEquals(LocationSource.PHONE, choice.source)
            assertEquals(phone, choice.point)
        }
    }
    @Test fun liveFixBecomesLastKnownAndExpiresAtFiveMinutes() {
        assertEquals(LocationSource.MODULE, choose(elapsed=4899).source)
        assertEquals(LocationSource.MODULE_LAST_KNOWN, choose(elapsed=4900).source)
        assertEquals(LocationSource.MODULE_LAST_KNOWN, choose(elapsed=299899).source)
        assertEquals(LocationSource.PHONE, choose(elapsed=299900).source)
        for (age in listOf(null, -1L, 300000L, Long.MAX_VALUE))
            assertEquals(LocationSource.PHONE, choose(live.copy(ageMs=age)).source)
        assertEquals(LocationSource.PHONE, choose(elapsed=-1).source)
    }
    @Test fun missingOrInvalidCoordinatesDoNotContaminatePhonePoint() {
        for (gps in listOf(live.copy(latitude=null),live.copy(longitude=null),live.copy(latitude=91.0),
                           live.copy(longitude=181.0),live.copy(latitude=Double.NaN)))
            assertEquals(phone, choose(gps).point)
    }
    @Test fun zeroCoordinatesAndZeroAltitudeAreRealValues() {
        val point = choose(live.copy(latitude=0.0,longitude=0.0,altitude=0.0)).point!!
        assertEquals(0.0,point.latitude,0.0)
        assertEquals(0.0,point.longitude,0.0)
        assertEquals(0.0,point.altitude!!,0.0)
    }
    @Test fun noSourcesMeansNullAndLiveFixReturnsAutomatically() {
        assertEquals(LocationSource.NONE, choose(null,phonePoint=null).source)
        assertNull(choose(null,phonePoint=null).point)
        assertEquals(LocationSource.MODULE, choose(phonePoint=null).source)
        assertEquals(LocationSource.PHONE,choose(live.copy(status="SEARCHING")).source)
        assertEquals(LocationSource.MODULE,choose().source)
    }
    @Test fun gpsUtcUsedOnlyForFreshModuleFixAndPhoneTimeIsFallback() {
        assertEquals(live.utcMillis!!,LocationSelection.measuredAt(choose(),live,123L))
        assertEquals(123L,LocationSelection.measuredAt(choose(live.copy(status="SEARCHING")),live,123L))
        assertEquals(123L,LocationSelection.measuredAt(choose(),live.copy(utcMillis=null),123L))
    }
}
