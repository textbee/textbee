package com.vernu.sms.helpers

import com.google.android.gms.common.ConnectionResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RegistrationChecksTest {
    @Test
    fun acceptsADashboardDeviceId() {
        assertTrue(RegistrationChecks.isValidDeviceId("6a1b2c3d4e5f60718293a4b5"))
        assertTrue(RegistrationChecks.isValidDeviceId("  6A1B2C3D4E5F60718293A4B5 "))
    }

    @Test
    fun rejectsIdsWithTheWrongLengthOrCharacters() {
        assertFalse(RegistrationChecks.isValidDeviceId(""))
        assertFalse(RegistrationChecks.isValidDeviceId("6a1b2c3d4e5f60718293a4b"))
        assertFalse(RegistrationChecks.isValidDeviceId("6a1b2c3d4e5f60718293a4b5c"))
        assertFalse(RegistrationChecks.isValidDeviceId("6a1b2c3d4e5f60718293a4bz"))
        // An API key pasted into the Device ID field
        assertFalse(RegistrationChecks.isValidDeviceId("a1b2c3d4-e5f6-7081-92a3-b4c5d6e7f809"))
    }

    @Test
    fun aTipOnlyForWhatTheUserCanFix() {
        assertTrue(RegistrationChecks.playServicesTip(ConnectionResult.SERVICE_DISABLED)!!.contains("turned off"))
        assertTrue(RegistrationChecks.playServicesTip(ConnectionResult.SERVICE_VERSION_UPDATE_REQUIRED)!!.contains("out of date"))
        for (status in listOf(null, ConnectionResult.SUCCESS, ConnectionResult.SERVICE_MISSING,
            ConnectionResult.SERVICE_INVALID, ConnectionResult.SERVICE_UPDATING)) {
            assertNull("status $status", RegistrationChecks.playServicesTip(status))
        }
    }

    private val stored = "6a1b2c3d4e5f60718293a4b5"
    private val other = "7a1b2c3d4e5f60718293a4b5"

    @Test
    fun addingAnApiKeyAlwaysUpdatesTheStoredDevice() {
        // Whatever the other flags say, as after process death with nothing restored
        for (returning in listOf(true, false)) for (useExisting in listOf(true, false)) for (entered in listOf("", other)) {
            assertEquals(DeviceRequest(true, stored),
                RegistrationChecks.deviceRequest(true, stored, returning, useExisting, entered))
        }
    }

    @Test
    fun addingAnApiKeyWithNoStoredDeviceMakesNoRequest() {
        assertNull(RegistrationChecks.deviceRequest(true, "", true, true, other))
        assertNull(RegistrationChecks.deviceRequest(true, "", false, false, ""))
    }

    @Test
    fun plainOnboardingRegistersOrReconnects() {
        assertEquals(DeviceRequest(false), RegistrationChecks.deviceRequest(false, "", false, false, ""))
        // A stored id from an earlier setup does not change plain onboarding
        assertEquals(DeviceRequest(false), RegistrationChecks.deviceRequest(false, stored, false, false, ""))
        assertEquals(DeviceRequest(false), RegistrationChecks.deviceRequest(false, "", false, true, ""))
        assertEquals(DeviceRequest(true, other), RegistrationChecks.deviceRequest(false, stored, false, true, other))
        assertEquals(DeviceRequest(true, other), RegistrationChecks.deviceRequest(false, "", true, true, other))
        assertEquals(DeviceRequest(true, ""), RegistrationChecks.deviceRequest(false, "", true, true, ""))
    }

    @Test
    fun sendingNeedsBothTheDeviceIdAndTheApiKey() {
        assertTrue(RegistrationChecks.hasRegistration("6a1b2c3d4e5f60718293a4b5", "key"))
        assertFalse(RegistrationChecks.hasRegistration("", "key"))
        assertFalse(RegistrationChecks.hasRegistration("6a1b2c3d4e5f60718293a4b5", ""))
        assertFalse(RegistrationChecks.hasRegistration(null, "key"))
        assertFalse(RegistrationChecks.hasRegistration("6a1b2c3d4e5f60718293a4b5", null))
    }

    @Test
    fun aPushForAnotherDeviceIsIgnored() {
        val mine = "6a1b2c3d4e5f60718293a4b5"
        val other = "7b1b2c3d4e5f60718293a4b5"
        assertFalse("missing", RegistrationChecks.isForOtherDevice(null, mine))
        assertFalse("empty", RegistrationChecks.isForOtherDevice("", mine))
        assertFalse("equal", RegistrationChecks.isForOtherDevice(mine, mine))
        assertTrue("different", RegistrationChecks.isForOtherDevice(other, mine))
        assertTrue("not registered", RegistrationChecks.isForOtherDevice(other, ""))
        assertTrue("not registered", RegistrationChecks.isForOtherDevice(other, null))
        assertFalse("not registered, no id", RegistrationChecks.isForOtherDevice(null, ""))
    }

    @Test
    fun workRunsOnlyForTheStoredDevice() {
        val mine = "6a1b2c3d4e5f60718293a4b5"
        val other = "7b1b2c3d4e5f60718293a4b5"
        assertTrue("key absent", RegistrationChecks.isCurrentDevice(null, mine))
        assertTrue("key absent, not connected", RegistrationChecks.isCurrentDevice(null, ""))
        assertTrue("equal", RegistrationChecks.isCurrentDevice(mine, mine))
        assertFalse("different", RegistrationChecks.isCurrentDevice(other, mine))
        assertFalse("stored id empty", RegistrationChecks.isCurrentDevice(mine, ""))
        assertFalse("stored id missing", RegistrationChecks.isCurrentDevice(mine, null))
    }
}
