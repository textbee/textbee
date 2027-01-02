package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SimStatusTest {
    private val one = SimRead(3, 0, "Example Mobile", "Work", "us", "READY", "IN_SERVICE", 3)
    private val two = SimRead(7, 1, "Sample Tel", "Home", "us", "READY", "IN_SERVICE", 4)
    private val both = SimReading(sims = listOf(one, two), slotStates = listOf("READY", "READY"))
    private val none = SimReading(slotStates = listOf("ABSENT", "NOT_READY"))

    private var now = 1_000L
    private val status = SimStatus()

    /** One read every 5 seconds, as on the screen. */
    private fun read(r: SimReading, times: Int = 1, gapMs: Long = 5_000): SimSection {
        var section: SimSection = SimSection.Loading
        repeat(times) { section = status.update(r, now); now += gapMs }
        return section
    }

    private fun rows(section: SimSection) = (section as SimSection.Cards).rows

    @Test
    fun theNumberIsTheSlotPlusOne() {
        val rows = rows(read(both))
        assertEquals(listOf(1, 2), rows.map { it.sim })
        assertEquals(listOf("Example Mobile", "Sample Tel"), rows.map { it.name })
        assertEquals(listOf(null, null), rows.map { it.problem })
    }

    @Test
    fun aPhoneWithOnlySim2SaysSim2() {
        val row = rows(read(both.copy(sims = listOf(two)))).single()
        assertEquals(2, row.sim)
        assertEquals("\"sim\": 2", SimReport.simRequestField(row.slot!!))
        assertEquals("\"simSlotIndex\": 1", SimReport.slotRequestField(row.slot))
    }

    @Test
    fun anUnknownSlotHasNoNumber() {
        for (slot in listOf(null, -1, 8)) {
            val row = rows(SimStatus().update(SimReading(sims = listOf(one.copy(slot = slot))), 0)).single()
            assertNull(row.sim)
            assertEquals("id:3", row.key)
        }
    }

    @Test
    fun rowsFollowTheSlotOrder() {
        assertEquals(listOf(1, 2), rows(read(both.copy(sims = listOf(two, one)))).map { it.sim })
    }

    @Test
    fun noServiceShowsOnlyAfterItHeldAndClearsAtOnce() {
        for (state in listOf("OUT_OF_SERVICE", "EMERGENCY_ONLY", "POWER_OFF")) {
            val s = SimStatus()
            val bad = both.copy(sims = listOf(one, two.copy(serviceState = state)))
            assertNull(rows(s.update(bad, 0))[1].problem)
            // A tap on Refresh right after is not a second opinion
            assertNull(rows(s.update(bad, 50))[1].problem)
            val rows = rows(s.update(bad, 5_000))
            assertEquals(SimProblem.NO_SERVICE, rows[1].problem)
            assertNull(rows[0].problem)
            assertNull(rows(s.update(both, 10_000))[1].problem)
            assertNull(rows(s.update(bad, 15_000))[1].problem)
        }
    }

    @Test
    fun statesThatSayNothingAreNoProblem() {
        for (card in listOf(null, "READY", "UNKNOWN", "NOT_READY", "ABSENT")) {
            for (service in listOf(null, "UNKNOWN", "IN_SERVICE")) {
                val r = SimReading(sims = listOf(one.copy(simState = card, serviceState = service)))
                val s = SimStatus()
                s.update(r, 0)
                assertNull(rows(s.update(r, 9_000)).single().problem)
            }
        }
    }

    @Test
    fun aLockedSimShowsAtOnceAndBeatsNoService() {
        val locked = one.copy(simState = "PIN_REQUIRED", serviceState = "OUT_OF_SERVICE")
        assertEquals(SimProblem.PIN_LOCKED, rows(read(both.copy(sims = listOf(locked, two))))[0].problem)
        assertEquals(SimProblem.PIN_LOCKED, rows(read(both.copy(sims = listOf(locked, two)), 3))[0].problem)
    }

    @Test
    fun aBrokenCardThatAndroidLeavesOutStillHasARow() {
        val r = SimReading(sims = listOf(two), slotStates = listOf("CARD_IO_ERROR", "READY"))
        assertEquals(1, rows(read(r)).size)
        val rows = rows(read(r))
        assertEquals(listOf(1, 2), rows.map { it.sim })
        assertEquals(SimProblem.CARD_ERROR, rows[0].problem)
        assertNull(rows[0].subscriptionId)
        assertTrue(SimSection.Cards(false, rows).canSend)
    }

    @Test
    fun aListedSimNeverGetsASecondRow() {
        val locked = one.copy(simState = "PIN_REQUIRED")
        val r = SimReading(sims = listOf(locked, two), slotStates = listOf("PIN_REQUIRED", "READY"))
        assertEquals(2, rows(read(r, 3)).size)
        // The listed SIM could be the faulty one
        val unknown = SimReading(sims = listOf(locked.copy(slot = null)), slotStates = listOf("PIN_REQUIRED"))
        assertEquals(1, rows(read(unknown, 3)).size)
    }

    @Test
    fun noSimNeedsTwoReadsAndEmptySlots() {
        read(both)
        assertEquals(2, rows(read(none)).size)
        assertEquals(SimSection.NoSim, read(none))
        assertEquals(2, rows(read(both)).size)
    }

    @Test
    fun anEmptyListWithACardInsideIsNotNoSim() {
        // The phone service restarts, or a permission manager hides the SIMs
        for (states in listOf(listOf("READY", "ABSENT"), listOf("UNKNOWN"), listOf(null), emptyList())) {
            val s = SimStatus()
            s.update(both, 0)
            val r = SimReading(slotStates = states)
            assertEquals(2, rows(s.update(r, 5_000)).size)
            assertEquals(2, rows(s.update(r, 10_000)).size)
            assertEquals(SimSection.Hidden, s.update(r, 15_000))
        }
    }

    @Test
    fun theFirstReadNeverClaimsNoSim() {
        assertEquals(SimSection.Loading, read(none))
        assertEquals(SimSection.NoSim, read(none))
    }

    @Test
    fun hiddenWithoutPermissionOrPhone() {
        read(both)
        assertEquals(SimSection.Hidden, read(SimReading(permission = false)))
        assertEquals(SimSection.Hidden, read(none.copy(telephony = false, airplaneMode = true), 3))
        assertEquals(1, rows(read(SimReading(telephony = false, sims = listOf(one)))).size)
    }

    @Test
    fun airplaneModeIsOneMessageAndKeepsALock() {
        val off = listOf(one.copy(serviceState = "POWER_OFF"), two.copy(simState = "PIN_REQUIRED", serviceState = "POWER_OFF"))
        val section = read(both.copy(airplaneMode = true, sims = off), 3) as SimSection.Cards
        assertTrue(section.airplaneMode)
        assertEquals(listOf(null, SimProblem.PIN_LOCKED), section.rows.map { it.problem })
        assertTrue(section.rows.all { it.dimmed })
        assertFalse(section.canSend)
        assertEquals(SimSection.Cards(true, emptyList()), read(none.copy(airplaneMode = true)))
    }

    @Test
    fun theWaitStartsAgainWhenAirplaneModeEnds() {
        read(none.copy(airplaneMode = true), 3)
        assertEquals(SimSection.Hidden, read(none))
        assertEquals(SimSection.NoSim, read(none))

        val broken = SimReading(airplaneMode = true, slotStates = listOf("CARD_IO_ERROR"))
        assertEquals(1, rows(read(broken, 2)).size)
        val s = SimStatus()
        s.update(broken, 0)
        s.update(broken, 5_000)
        val after = s.update(broken.copy(airplaneMode = false), 10_000) as SimSection.Cards
        assertFalse(after.airplaneMode)
    }

    @Test
    fun theAirplaneMessageGoesWithTheMode() {
        read(both.copy(airplaneMode = true, sims = listOf(one.copy(serviceState = "POWER_OFF"))))
        val starting = read(SimReading(slotStates = listOf("UNKNOWN"))) as SimSection.Cards
        assertFalse(starting.airplaneMode)
        assertFalse(starting.rows.single().dimmed)
    }

    @Test
    fun wifiCallingInAirplaneModeStaysNormal() {
        val section = read(both.copy(airplaneMode = true)) as SimSection.Cards
        assertTrue(section.rows.none { it.dimmed })
        assertTrue(section.canSend)
    }

    @Test
    fun aStatusTextNeverReplacesTheName() {
        val lost = two.copy(carrierName = "No service", serviceState = "OUT_OF_SERVICE")
        assertEquals("Home", rows(read(both.copy(sims = listOf(lost)))).single().name)
        assertNull(rows(read(both.copy(sims = listOf(lost.copy(displayName = "SIM 2"))))).single().name)
        assertEquals("Work", rows(read(both.copy(sims = listOf(one.copy(carrierName = " "))))).single().name)
    }

    @Test
    fun canSendIsFalseOnlyWhenNoSimCan() {
        val locked = one.copy(simState = "PUK_REQUIRED")
        assertTrue(read(both.copy(sims = listOf(locked, two))).canSend)
        assertFalse(read(both.copy(sims = listOf(locked))).canSend)
        assertTrue(read(both.copy(sims = listOf(one.copy(serviceState = "OUT_OF_SERVICE"))), 3).canSend)
        assertFalse(SimSection.NoSim.canSend)
        assertTrue(SimSection.Hidden.canSend)
    }

    @Test
    fun theSameReadGivesAnEqualSection() {
        assertEquals(read(both), read(both))
    }
}
