package com.vernu.sms.helpers

import androidx.work.ExistingPeriodicWorkPolicy
import com.vernu.sms.workers.HeartbeatWorker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HeartbeatScheduleTest {
    @Test
    fun theSamePeriodKeepsTheJob() {
        for (afterRun in listOf(false, true)) {
            assertEquals(
                ScheduleDecision(ExistingPeriodicWorkPolicy.KEEP, 30, 0),
                HeartbeatManager.scheduleDecision(30, 30, afterRun),
            )
        }
    }

    @Test
    fun aNewPeriodAfterARunReplacesTheJobAndStartsItOnePeriodLater() {
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 60, 60),
            HeartbeatManager.scheduleDecision(60, 30, afterRun = true),
        )
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 30, 30),
            HeartbeatManager.scheduleDecision(30, null, afterRun = true),
        )
    }

    @Test
    fun aOneShotRunMovesThePeriodicJobOnlyWhenThePeriodChanged() {
        // A one-shot reschedules with afterRun, since it just sent a heartbeat
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.KEEP, 30, 0),
            HeartbeatManager.scheduleDecision(30, 30, afterRun = true),
        )
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 120, 120),
            HeartbeatManager.scheduleDecision(120, 30, afterRun = true),
        )
    }

    @Test
    fun otherCallersReplaceTheJobWithNoDelay() {
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 60, 0),
            HeartbeatManager.scheduleDecision(60, 30, afterRun = false),
        )
        // A fresh install runs the job at once
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 30, 0),
            HeartbeatManager.scheduleDecision(30, null, afterRun = false),
        )
    }

    @Test
    fun theWantedPeriodIsClamped() {
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 15, 15),
            HeartbeatManager.scheduleDecision(5, 30, afterRun = true),
        )
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.KEEP, 240, 0),
            HeartbeatManager.scheduleDecision(1_000, 240, afterRun = true),
        )
        // A stored applied value outside the range never matches, so the job is replaced once
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 15, 0),
            HeartbeatManager.scheduleDecision(15, 10, afterRun = false),
        )
    }

    // Applies to periodic and one-shot runs alike
    @Test
    fun onlyARunningEligibleJobQueuesItselfAgain() {
        assertTrue(HeartbeatWorker.reschedulesAfterRun(stopped = false, eligible = true))
        assertFalse(HeartbeatWorker.reschedulesAfterRun(stopped = true, eligible = true))
        assertFalse(HeartbeatWorker.reschedulesAfterRun(stopped = false, eligible = false))
        assertFalse(HeartbeatWorker.reschedulesAfterRun(stopped = true, eligible = false))
    }

    @Test
    fun aChangedNetworkReplacesTheJobOnce() {
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 30, 30),
            HeartbeatManager.scheduleDecision(30, 30, afterRun = true, networkChanged = true),
        )
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE, 30, 0),
            HeartbeatManager.scheduleDecision(30, 30, afterRun = false, networkChanged = true),
        )
        assertEquals(
            ScheduleDecision(ExistingPeriodicWorkPolicy.KEEP, 30, 0),
            HeartbeatManager.scheduleDecision(30, 30, afterRun = true, networkChanged = false),
        )
    }

    @Test
    fun onlyPhonesWithPushWaitForACheckedNetwork() {
        for (delivery in Delivery.values()) {
            assertEquals("$delivery", delivery == Delivery.PUSH, JobNetwork.needsChecked(delivery, noPush = false))
        }
    }

    // The server kept the old token of a phone that reconnected where Google is blocked
    @Test
    fun pushModeOnAPhoneWithoutATokenTakesAnyNetwork() {
        val delivery = Delivery.of("push", noPush = true, fastClaims = false)
        assertEquals(Delivery.PUSH, delivery)
        assertFalse(JobNetwork.needsChecked(delivery, noPush = true))
    }

    @Test
    fun onlyBelowAndroid9AJobRunsWithoutANetwork() {
        assertTrue(JobNetwork.runsWithoutNetwork(needsChecked = false, sdkInt = 27))
        assertFalse(JobNetwork.runsWithoutNetwork(needsChecked = false, sdkInt = 28))
        assertFalse(JobNetwork.runsWithoutNetwork(needsChecked = true, sdkInt = 27))
    }

    @Test
    fun aHeartbeatIsStaleAfterTwoPeriods() {
        val minute = 60_000L
        val now = 10_000_000_000L
        assertFalse(HeartbeatManager.isStale(now - 60 * minute, now, 30))
        assertTrue(HeartbeatManager.isStale(now - 61 * minute, now, 30))
        assertFalse(HeartbeatManager.isStale(now - 61 * minute, now, 60))
        assertFalse("just connected", HeartbeatManager.isStale(null, now, 30))
        assertFalse("clock set back", HeartbeatManager.isStale(now + minute, now, 30))
    }

    @Test
    fun onlyTheFirstHeartbeatWithoutPushIsRetried() {
        assertTrue(HeartbeatWorker.retriesFirst(oneShot = true, ok = false, waitsForFirstReply = true, runAttemptCount = 0))
        assertFalse("sent", HeartbeatWorker.retriesFirst(true, true, true, 0))
        assertFalse("periodic", HeartbeatWorker.retriesFirst(false, false, true, 0))
        assertFalse("push, or already answered", HeartbeatWorker.retriesFirst(true, false, false, 0))
        assertFalse("too many", HeartbeatWorker.retriesFirst(true, false, true, HeartbeatWorker.MAX_FIRST_TRIES - 1))
    }
}
