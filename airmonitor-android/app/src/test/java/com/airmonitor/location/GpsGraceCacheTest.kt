package com.airmonitor.location

import org.junit.Assert.*
import org.junit.Test

class GpsGraceCacheTest {
    private val live = ModuleGps("LIVE",43.0,76.0,100,500.0,null,6,1_798_761_600_000L)
    private val searching = ModuleGps("SEARCHING",null,null,null,satellites=2)
    @Test fun searchingBeforeAnyFixDoesNotInventCoordinates() {
        val gps = GpsGraceCache().update("A",searching,1000)
        assertNull(LocationSelection.recentModule(gps,1000,1000))
    }
    @Test fun retainsCoordinateAndAdvancesUtcWithoutMixingOtherFields() {
        val cache=GpsGraceCache()
        cache.update("A",live,1000)
        val held=cache.update("A",searching,11000)!!
        assertEquals("LAST_KNOWN",held.status)
        assertEquals(10100L,held.ageMs!!)
        assertEquals(live.latitude,held.latitude)
        assertEquals(live.altitude,held.altitude)
        assertEquals(2,held.satellites)
        assertEquals(live.utcMillis!!+10000,held.utcMillis!!)
        val choice=LocationSelection.choose(held,11000,11500,null)
        assertEquals(LocationSource.MODULE_LAST_KNOWN,choice.source)
        assertEquals(live.utcMillis!!+10500,LocationSelection.measuredAt(choice,held,123,500))
    }
    @Test fun repeatedSearchingDoesNotExtendDeadline() {
        val cache=GpsGraceCache()
        cache.update("A",live,1000)
        for (now in listOf(2000L,100000L,200000L,300899L)) {
            val gps=cache.update("A",searching,now)
            assertEquals(LocationSource.MODULE_LAST_KNOWN,LocationSelection.choose(gps,now,now,null).source)
        }
        val gps=cache.update("A",searching,300900)
        assertEquals(LocationSource.NONE,LocationSelection.choose(gps,300900,300900,null).source)
    }
    @Test fun expiresOnUiClockEvenWithoutNewNotificationsAndThenUsesPhone() {
        val phone=GpsPoint(44.0,77.0,8f,null)
        assertEquals(LocationSource.MODULE_LAST_KNOWN,LocationSelection.choose(live,1000,300899,phone).source)
        val choice=LocationSelection.choose(live,1000,300900,phone)
        assertEquals(LocationSource.PHONE,choice.source)
        assertEquals(phone,choice.point)
        assertEquals(999L,LocationSelection.measuredAt(choice,live,999,299900))
    }
    @Test fun freshFixRestoresLiveAndStartsANewDeadline() {
        val cache=GpsGraceCache();cache.update("A",live,1000)
        cache.update("A",searching,10000)
        val newFix=live.copy(latitude=42.0,utcMillis=live.utcMillis!!+20000)
        assertEquals(newFix,cache.update("A",newFix,21000))
        assertEquals(42.0,cache.update("A",searching,32000)!!.latitude!!,0.0)
    }
    @Test fun devicesAndReconnectsNeverShareCachedCoordinates() {
        val cache=GpsGraceCache();cache.update("A",live,1000)
        assertNull(cache.update("B",searching,2000)!!.latitude)
        cache.update("A",live,3000);cache.reset()
        assertNull(cache.update("A",searching,4000)!!.latitude)
    }
    @Test fun unverifiedLastKnownFromFirmwareIsNotTrustedOnColdStart() {
        val cache=GpsGraceCache()
        assertNull(cache.update("A",live.copy(status="LAST_KNOWN"),1000)!!.latitude)
        assertNull(cache.update("A",live.copy(ageMs=10000),2000)!!.latitude)
    }
    @Test fun invalidClockAndMissingUtcDoNotCreateFrozenTimes() {
        val cache=GpsGraceCache();cache.update("A",live.copy(utcMillis=null),1000)
        val held=cache.update("A",searching,2000)!!
        val choice=LocationSelection.choose(held,2000,2500,null)
        assertEquals(888L,LocationSelection.measuredAt(choice,held,888,500))
        assertNull(LocationSelection.ageMs(live,2000,1000))
        assertNull(LocationSelection.ageMs(live.copy(ageMs=Long.MAX_VALUE),1000,1001))
    }
}
