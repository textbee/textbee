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
}
