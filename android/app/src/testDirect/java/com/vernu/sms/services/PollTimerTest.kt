package com.vernu.sms.services

import org.junit.Assert.assertEquals
import org.junit.Test

class PollTimerTest {
    private fun active(
        configured: Int = 60, pullEnabled: Boolean = true, gatewayEnabled: Boolean = true,
        registered: Boolean = true, keyRejected: Boolean = false,
    ) = PollTimer.activeSeconds(configured, pullEnabled, gatewayEnabled, registered, keyRejected)

    @Test
    fun fastClaimsNeedEveryCondition() {
        assertEquals(60, active())
        assertEquals("no interval", 0, active(configured = 0))
        assertEquals("claiming off", 0, active(pullEnabled = false))
        assertEquals("gateway off", 0, active(gatewayEnabled = false))
        assertEquals("disconnected", 0, active(registered = false))
        assertEquals("key refused", 0, active(keyRejected = true))
    }

    @Test
    fun theNextClaimIsNeverEarlierThanTheMinimumGap() {
        assertEquals(61_000L, PollTimer.delayMs(60, 30, idle = false, batteryUnrestricted = false))
        assertEquals(31_000L, PollTimer.delayMs(30, 30, idle = false, batteryUnrestricted = false))
        assertEquals(121_000L, PollTimer.delayMs(60, 120, idle = false, batteryUnrestricted = false))
    }

    @Test
    fun dozeSpreadsTheClaimsUnlessBatteryUsageIsUnrestricted() {
        assertEquals(PollTimer.IDLE_INTERVAL_MS, PollTimer.delayMs(60, 30, idle = true, batteryUnrestricted = false))
        assertEquals(61_000L, PollTimer.delayMs(60, 30, idle = true, batteryUnrestricted = true))
        assertEquals(901_000L, PollTimer.delayMs(900, 30, idle = true, batteryUnrestricted = false))
    }
}
