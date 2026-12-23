package com.vernu.sms.helpers

import com.google.gson.JsonNull
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PullClientTest {
    private val now = 10_000_000_000L
    private val window = PullClient.WINDOW_MS

    @Test
    fun anIdleQueueTakesAFullBatch() {
        assertEquals(25, PullClient.claimLimit(aheadMs = 0, gapMs = 5_000))
        assertEquals(25, PullClient.claimLimit(aheadMs = 0, gapMs = 0))
    }

    @Test
    fun theLimitShrinksAsTheQueueFills() {
        assertEquals(10, PullClient.claimLimit(aheadMs = window - 60_000, gapMs = 5_000))
        assertEquals(0, PullClient.claimLimit(aheadMs = window, gapMs = 5_000))
        assertEquals(0, PullClient.claimLimit(aheadMs = window + 60_000, gapMs = 5_000))
    }

    @Test
    fun aShortSendGapCountsAsSixSecondsPerSend() {
        // 25 claimed sends book half the window, so two batches fill it
        assertEquals(25, PullClient.claimLimit(aheadMs = 25 * PullClient.MIN_SEND_GAP_MS, gapMs = 0))
        assertEquals(0, PullClient.claimLimit(aheadMs = 50 * PullClient.MIN_SEND_GAP_MS, gapMs = 1_000))
    }

    @Test
    fun aLongSendGapStillTakesOneMessage() {
        assertEquals(1, PullClient.claimLimit(aheadMs = 0, gapMs = 3_600_000))
        assertEquals(5, PullClient.claimLimit(aheadMs = 0, gapMs = 60_000))
    }

    @Test
    fun doorbellsKeepThirtySecondsApart() {
        val gap = DeviceConfig.CLAIM_MIN_GAP_SECONDS.default * 1000L
        assertEquals(0, plan("timer", lastClaimMs = now - gap + 1))
        assertEquals(25, plan("timer", lastClaimMs = now - gap))
        // A clock that moved backwards must not block claims
        assertEquals(25, plan("timer", lastClaimMs = now + 60_000))
    }

    @Test
    fun theMinimumGapComesFromTheConfig() {
        val gap = 120_000L
        assertEquals(0, PullClient.plan("timer", now, now - gap + 1, 0, false, 0, 5_000, gap))
        assertEquals(25, PullClient.plan("timer", now, now - gap, 0, false, 0, 5_000, gap))
    }

    @Test
    fun onlyAClaimReplyWithAConfigObjectIsRead() {
        assertTrue(PullClient.readsConfig(JsonParser.parseString("{}")))
        assertTrue(PullClient.readsConfig(JsonParser.parseString("""{"pullEnabled":true}""")))
        assertFalse(PullClient.readsConfig(null))
        assertFalse(PullClient.readsConfig(JsonNull.INSTANCE))
        assertFalse(PullClient.readsConfig(JsonParser.parseString("[]")))
        assertFalse(PullClient.readsConfig(JsonParser.parseString("true")))
    }

    @Test
    fun noClaimBeforeTheServerAllowsIt() {
        assertEquals(0, plan("timer", nextClaimMs = now + 1))
        assertEquals(0, plan(PullClient.DRAIN, nextClaimMs = now + 1, more = true))
        assertEquals(25, plan("timer", nextClaimMs = now))
        assertEquals(25, plan("timer", nextClaimMs = now + PullClient.MAX_RETRY_AFTER_MS + 1))
    }

    @Test
    fun onlyATooEarlyClaimKeepsTheRefillGoing() {
        assertTrue(PullClient.keepsMore(429))
        for (code in listOf(400, 401, 403, 404, 500, 503)) assertFalse("code $code", PullClient.keepsMore(code))
    }

    @Test
    fun drainNeedsMoreAndAHalfEmptyQueue() {
        assertEquals(0, plan(PullClient.DRAIN, more = false))
        assertEquals(25, plan(PullClient.DRAIN, more = true, lastClaimMs = now - 1))
        assertEquals(0, plan(PullClient.DRAIN, more = true, aheadMs = window / 2 + 1))
        assertEquals(25, plan(PullClient.DRAIN, more = true, aheadMs = window / 2))
    }

    @Test
    fun aClockSetBackDoesNotBlockClaims() {
        val minute = 60_000L
        val until = now + 45 * minute
        assertEquals(until, PullClient.storedUntil(until, now, now))
        assertEquals(until, PullClient.storedUntil(until, now, now + minute))
        assertEquals("an older build stored no time", until, PullClient.storedUntil(until, 0, now))
        for (back in listOf(30 * minute, 5 * 60 * minute)) {
            val earlier = now - back
            assertEquals("back $back", 0L, PullClient.storedUntil(until, now, earlier))
            // Without the check a retry time could hold a claim for up to an hour
            assertEquals("back $back", 25, PullClient.plan(
                "timer", earlier, now, PullClient.storedUntil(now + minute, now, earlier), false, 0, 5_000))
        }
        assertEquals(0, PullClient.plan("timer", now - 30 * minute, now, now + minute, false, 0, 5_000))
    }

    @Test
    fun theCpuStaysAwakeOnlyForSendsThatWait() {
        val gap = 5_000L
        assertEquals("nothing queued", 0L, PullClient.sendHoldMs(0, 10 * gap, gap))
        assertEquals("one send, due now", 0L, PullClient.sendHoldMs(1, gap, gap))
        assertEquals("no gap", 0L, PullClient.sendHoldMs(25, 0, 0))
        // 25 sends: the last one starts after 24 gaps
        assertEquals(24 * gap + PullClient.SEND_HOLD_MARGIN_MS, PullClient.sendHoldMs(25, 25 * gap, gap))
        // The next send comes only after an hour, so holding the CPU would not help it
        assertEquals("long gap", 0L, PullClient.sendHoldMs(2, 2 * 3_600_000L, 3_600_000L))
        assertEquals("behind a long queue", 0L, PullClient.sendHoldMs(1, PullClient.MAX_SEND_HOLD_MS + 2 * gap, gap))
        assertEquals("some are late", PullClient.MAX_SEND_HOLD_MS, PullClient.sendHoldMs(25, 25 * 60_000L, 60_000L))
    }

    @Test
    fun aClaimIdLastsUntilItsReplyIsHandled() {
        val used = PullClient.ClaimId("a")
        assertEquals(used, PullClient.nextClaimId(used, PullClient.ClaimEnd.NO_REPLY))
        assertEquals("a new id", PullClient.ClaimId(null), PullClient.nextClaimId(used, PullClient.ClaimEnd.HANDLED))
    }

    @Test
    fun aMessageThatWasNotQueuedIsAskedForOnceMore() {
        val notQueued = PullClient.ClaimEnd.NOT_ALL_QUEUED
        val again = PullClient.nextClaimId(PullClient.ClaimId("a"), notQueued)
        assertEquals(PullClient.ClaimId("a", kept = true), again)
        // A lost reply in between does not start the count again
        val afterLoss = PullClient.nextClaimId(again, PullClient.ClaimEnd.NO_REPLY)
        assertEquals(again, afterLoss)
        assertEquals(PullClient.ClaimId(null), PullClient.nextClaimId(afterLoss, notQueued))
    }

    private fun plan(
        reason: String, lastClaimMs: Long = 0, nextClaimMs: Long = 0,
        more: Boolean = false, aheadMs: Long = 0,
    ) = PullClient.plan(reason, now, lastClaimMs, nextClaimMs, more, aheadMs, 5_000)
}
