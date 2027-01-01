package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Test

class OpenAppChecksTest {
    private val now = 1_000_000_000L
    private fun delay(lastClaimMs: Long, serverWaitMs: Long = 0L) =
        OpenAppChecks.delayMs(now, lastClaimMs, intervalMs = 61_000L, serverWaitMs = serverWaitMs)

    @Test
    fun anOldLastClaimMeansNow() {
        assertEquals(0L, delay(now - 10 * 60_000L))
        assertEquals("never claimed", 0L, delay(0L))
        assertEquals("exactly due", 0L, delay(now - 61_000L))
    }

    @Test
    fun aRecentClaimOfAnyKindCounts() {
        assertEquals(41_000L, delay(now - 20_000L))
        assertEquals(61_000L, delay(now))
    }

    @Test
    fun waitsAsLongAsTheServerAsked() {
        assertEquals(300_000L, delay(0L, serverWaitMs = 300_000L))
        assertEquals(41_000L, delay(now - 20_000L, serverWaitMs = 5_000L))
    }

    @Test
    fun aLastClaimInTheFutureIsAClockChange() {
        assertEquals(0L, delay(now + 60 * 60_000L))
    }

    // A network error resets the last claim to 0
    @Test
    fun aFailedCheckWaitsAFullIntervalAlsoAfterTheAppIsOpenedAgain() {
        fun after(sinceCheckMs: Long) =
            OpenAppChecks.delayMs(now, lastClaimMs = 0L, intervalMs = 61_000L, serverWaitMs = 0L, sinceCheckMs = sinceCheckMs)
        assertEquals(51_000L, after(10_000L))
        assertEquals(0L, after(61_000L))
        assertEquals(0L, after(10 * 60_000L))
    }

    @Test
    fun theShortestGapAlsoHoldsForFastClaims() {
        assertEquals(60, DeviceConfig.claimIntervalSeconds(60, 30))
        assertEquals(300, DeviceConfig.claimIntervalSeconds(30, 300))
        assertEquals("no interval from the server", 0, DeviceConfig.claimIntervalSeconds(0, 300))
    }
}
