package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Test

class PushStateTest {
    private fun of(mode: String?, noPush: Boolean, fastClaims: Boolean = false) = Delivery.of(mode, noPush, fastClaims)

    @Test
    fun theServerDecidesTheDelivery() {
        for (noPush in listOf(true, false)) for (fast in listOf(true, false)) {
            assertEquals(Delivery.PUSH, of("push", noPush, fast))
            assertEquals(Delivery.POLL, of("poll", noPush, fast))
            assertEquals(Delivery.NONE, of("none", noPush, fast))
        }
    }

    @Test
    fun aMissingModeMattersOnlyWithoutAToken() {
        assertEquals(Delivery.OLD_SERVER, of("", noPush = true))
        assertEquals(Delivery.UNKNOWN, of(null, noPush = true))
        for (mode in listOf("", null, "later")) assertEquals("mode $mode", Delivery.PUSH, of(mode, noPush = false))
    }

    @Test
    fun aModeOfALaterServerPollsWhenItLetsThePhoneClaim() {
        assertEquals(Delivery.POLL, of("later", noPush = true, fastClaims = true))
        assertEquals(Delivery.POLL, of("later", noPush = false, fastClaims = true))
        assertEquals(Delivery.UNKNOWN, of("later", noPush = true, fastClaims = false))
    }

    // The two stored values behind the switch: null means the user never touched it
    private class Switch(var on: Boolean? = null, var byApp: Boolean = false) {
        fun config(delivery: Delivery, interval: Boolean) {
            when (PushState.stickyChange(delivery, interval, switchTouched = on != null, turnedOnByApp = byApp)) {
                StickyChange.NONE -> Unit
                StickyChange.TURN_ON -> { on = true; byApp = true }
                StickyChange.TURN_OFF -> { on = null; byApp = false }
            }
        }

        fun user(value: Boolean) {
            on = value
            byApp = false
        }
    }

    @Test
    fun theAppTurnsTheSwitchOnForPollAndOffAgainForPush() {
        val switch = Switch()
        repeat(2) {
            switch.config(Delivery.PUSH, interval = false)
            assertEquals(null, switch.on)
            repeat(3) { switch.config(Delivery.POLL, interval = true) }
            assertEquals(true, switch.on)
        }
    }

    @Test
    fun theAppAlsoTakesItsChoiceBackWhenFastChecksEnd() {
        for ((delivery, interval) in listOf(Delivery.NONE to false, Delivery.POLL to false, Delivery.PUSH to false)) {
            val switch = Switch()
            switch.config(Delivery.POLL, interval = true)
            switch.config(delivery, interval)
            assertEquals("$delivery", null, switch.on)
        }
    }

    @Test
    fun theUsersChoiceStays() {
        for (choice in listOf(true, false)) {
            val before = Switch().apply { user(choice) }
            before.config(Delivery.POLL, interval = true)
            before.config(Delivery.PUSH, interval = false)
            assertEquals(choice, before.on)

            val during = Switch().apply { config(Delivery.POLL, interval = true) }
            during.user(choice)
            during.config(Delivery.POLL, interval = true)
            during.config(Delivery.PUSH, interval = false)
            assertEquals(choice, during.on)
        }
    }
}
