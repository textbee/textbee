package com.vernu.sms.services

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PollAlarmTest {
    private fun active(
        configured: Int = 60, pullEnabled: Boolean = true, gatewayEnabled: Boolean = true,
        registered: Boolean = true, keyRejected: Boolean = false, stickyOn: Boolean = true,
    ) = PollAlarm.activeSeconds(configured, pullEnabled, gatewayEnabled, registered, keyRejected, stickyOn)

    @Test
    fun fastClaimsNeedEveryCondition() {
        assertEquals(60, active())
        assertEquals("no interval", 0, active(configured = 0))
        assertEquals("claiming off", 0, active(pullEnabled = false))
        assertEquals("gateway off", 0, active(gatewayEnabled = false))
        assertEquals("disconnected", 0, active(registered = false))
        assertEquals("key refused", 0, active(keyRejected = true))
        assertEquals("sticky off", 0, active(stickyOn = false))
    }

    @Test
    fun theNextClaimIsNeverEarlierThanTheMinimumGap() {
        assertEquals(61_000L, PollAlarm.delayMs(60, 30, 0, idle = false, batteryUnrestricted = false))
        assertEquals(31_000L, PollAlarm.delayMs(30, 30, 0, idle = false, batteryUnrestricted = false))
        assertEquals(121_000L, PollAlarm.delayMs(60, 120, 0, idle = false, batteryUnrestricted = false))
    }

    @Test
    fun dozeSpreadsTheClaimsUnlessBatteryUsageIsUnrestricted() {
        assertEquals(PollAlarm.IDLE_INTERVAL_MS, PollAlarm.delayMs(60, 30, 0, idle = true, batteryUnrestricted = false))
        assertEquals(61_000L, PollAlarm.delayMs(60, 30, 0, idle = true, batteryUnrestricted = true))
        assertEquals(901_000L, PollAlarm.delayMs(900, 30, 0, idle = true, batteryUnrestricted = false))
    }

    @Test
    fun anAlarmForASleepingPhoneGivesWayToAFasterOne() {
        val slow = PollAlarm.IDLE_INTERVAL_MS
        assertTrue("limit turned off", PollAlarm.needsNew(100_000L, 2 * slow, slow, 61_000L))
        assertFalse("still limited and asleep", PollAlarm.needsNew(100_000L, 2 * slow, slow, slow))
        assertFalse("the slow one comes sooner", PollAlarm.needsNew(slow - 30_000L, 2 * slow, slow, 61_000L))
        assertFalse("regular alarm on its way", PollAlarm.needsNew(10_000L, 122_000L, 61_000L, 61_000L))
        assertFalse("just set", PollAlarm.needsNew(0L, 122_000L, 61_000L, 61_000L))
        assertTrue("overdue", PollAlarm.needsNew(122_000L, 122_000L, 61_000L, 61_000L))
        assertTrue("none", PollAlarm.needsNew(5_000L, 0L, 0L, 61_000L))
    }

    @Test
    fun theNextClaimWaitsAsLongAsTheServerAsked() {
        assertEquals(301_000L, PollAlarm.delayMs(60, 30, 300_000L, idle = false, batteryUnrestricted = false))
        assertEquals(61_000L, PollAlarm.delayMs(60, 30, 20_000L, idle = false, batteryUnrestricted = false))
    }
}
