package com.airmonitor.bluetooth

import com.airmonitor.location.LocationSelection
import com.airmonitor.location.LocationSource
import org.junit.Assert.*
import org.junit.Test

class SensorPayloadTest {
    private val old = """{"device_id":"ESP32-001","temperature":27.9,"humidity":33.4,"mq135_raw":62}"""
    private val gps = """{"status":"LIVE","latitude":43.215412,"longitude":76.852147,"age_ms":100,"altitude_m":null,"satellites":6,"utc":"2026-12-04T10:20:30.000Z"}"""
    private val current = old.dropLast(1) + ",\"gps\":" + gps + "}"

    @Test fun oldFirmwareStillParsesAndUsesPhoneFallback() {
        val reading = SensorPayload.parse(old,1000)
        assertEquals(62,reading.mq135Raw)
        assertNull(reading.gps)
        assertEquals(LocationSource.NONE,LocationSelection.choose(reading.gps,1000,1000,null).source)
    }
    @Test fun parsesModuleCoordinatesAndUtcWithoutInventingAccuracy() {
        val reading = SensorPayload.parse(current,1000)
        val position = LocationSelection.module(reading.gps,1000,1000)!!
        assertEquals(43.215412,position.latitude,0.0000001)
        assertNull(position.accuracy)
        assertNull(position.altitude)
        assertEquals(java.time.Instant.parse("2026-12-04T10:20:30Z").toEpochMilli(),reading.gps!!.utcMillis!!)
    }
    @Test fun invalidUtcFallsBackWithoutRejectingClimateReading() {
        for (time in listOf("bad","2026-12-04T10:20:30","1980-01-01T00:00:00Z")) {
            val reading=SensorPayload.parse(current.replace("2026-12-04T10:20:30.000Z",time),1000)
            assertNull(reading.gps!!.utcMillis)
            assertEquals(62,reading.mq135Raw)
        }
    }
    @Test fun gpsWithoutAgeOrWithStringCoordinatesIsNotALivePosition() {
        for (body in listOf(current.replace("\"age_ms\":100,",""),current.replace("43.215412","\"43.215412\"")))
            assertNull(LocationSelection.module(SensorPayload.parse(body,1000).gps,1000,1000))
    }
    @Test fun flatGpsContractIsSupportedButRequiresFreshness() {
        val body = old.dropLast(1) + ",\"gps_status\":\"LIVE\",\"latitude\":0,\"longitude\":0,\"gps_age_ms\":0}"
        assertNotNull(LocationSelection.module(SensorPayload.parse(body,1000).gps,1000,1000))
    }
    @Test fun assemblesGpsJsonAtEveryMtuIncludingTwentyByteNotifications() {
        for (size in listOf(1,20,180,253,512)) {
            val frames=BleJsonFrames()
            val messages=(current+"\n").chunked(size).flatMapIndexed { i, chunk -> frames.append(chunk.toByteArray(),1000L+i) }
            assertEquals(listOf(current),messages)
            assertEquals(62,SensorPayload.parse(messages.single(),1000).mq135Raw)
        }
    }
    @Test fun oldCompleteJsonDoesNotWaitForNewlineAndFramesCanShareANotification() {
        val frames=BleJsonFrames()
        assertEquals(listOf(old),frames.append(old.toByteArray(),1000))
        assertEquals(listOf(current,old),frames.append((current+"\n"+old+"\n").toByteArray(),1100))
    }
    @Test fun partialFrameExpiresAndDisconnectResetDoesNotMixDevices() {
        val frames=BleJsonFrames()
        assertTrue(frames.append(current.take(20).toByteArray(),1000).isEmpty())
        assertEquals(listOf(old),frames.append(old.toByteArray(),6000))
        frames.append(current.take(20).toByteArray(),7000)
        frames.reset()
        assertEquals(listOf(old),frames.append(old.toByteArray(),7001))
    }
    @Test fun oversizedInputIsBounded() {
        assertThrows(IllegalArgumentException::class.java) { BleJsonFrames().append("x".repeat(2049).toByteArray(),1000) }
    }
    @Test fun stationClockTimestampIsPreservedEvenWhenCoordinatesComeFromPhone() {
        val stamp="2026-12-04T10:20:31.250Z"
        val body=old.dropLast(1)+",\"measured_at\":\"$stamp\",\"clock_source\":\"GPS_HOLDOVER\"}"
        val reading=SensorPayload.parse(body,1000)
        assertEquals("GPS_HOLDOVER",reading.clockSource)
        val choice=LocationSelection.choose(reading.gps,1000,2000,com.airmonitor.location.GpsPoint(44.0,77.0,8f,null))
        assertEquals(LocationSource.PHONE,choice.source)
        val time=LocationSelection.measuredAt(choice,reading.gps,123L,1000,reading.deviceTimeMillis)
        assertEquals(java.time.Instant.parse(stamp).toEpochMilli(),time)
    }
    @Test fun invalidOrUnsyncedStationClockFallsBackToExistingClockSelection() {
        for ((stamp,source) in listOf("bad" to "GPS_SYNCED","1970-01-01T00:00:00Z" to "GPS_SYNCED",
                "2026-12-04T10:20:30Z" to "UNSYNCED")) {
            val body=old.dropLast(1)+",\"measured_at\":\"$stamp\",\"clock_source\":\"$source\"}"
            assertNull(SensorPayload.parse(body,1000).deviceTimeMillis)
        }
    }
}
