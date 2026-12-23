package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Test

class PushStateTest {
    @Test
    fun theServerDecidesTheDelivery() {
        for (noPush in listOf(true, false)) {
            assertEquals(Delivery.PUSH, Delivery.of("push", noPush))
            assertEquals(Delivery.POLL, Delivery.of("poll", noPush))
            assertEquals(Delivery.NONE, Delivery.of("none", noPush))
        }
    }

    @Test
    fun aMissingModeMattersOnlyWithoutAToken() {
        assertEquals(Delivery.OLD_SERVER, Delivery.of("", noPush = true))
        assertEquals(Delivery.UNKNOWN, Delivery.of(null, noPush = true))
        assertEquals("a later mode", Delivery.UNKNOWN, Delivery.of("other", noPush = true))
        for (mode in listOf("", null, "other")) assertEquals("mode $mode", Delivery.PUSH, Delivery.of(mode, noPush = false))
    }

    private fun change(mode: String?, fast: Boolean = true, touched: Boolean = false, byApp: Boolean = false) =
        PushState.stickyChange(mode, fast, touched, byApp)

    @Test
    fun theAppTurnsTheStickyNotificationOnOnlyWhileUntouched() {
        assertEquals(StickyChange.TURN_ON, change("poll"))
        // On or off, by the user or already by the app
        assertEquals(StickyChange.NONE, change("poll", touched = true))
        assertEquals(StickyChange.NONE, change("poll", touched = true, byApp = true))
        assertEquals(StickyChange.NONE, change("poll", fast = false))
        for (mode in listOf("push", "none", null)) assertEquals("mode $mode", StickyChange.NONE, change(mode))
    }

    @Test
    fun theAppTakesBackOnlyItsOwnChoiceAndOnlyForPush() {
        assertEquals(StickyChange.TURN_OFF, change("push", fast = false, touched = true, byApp = true))
        assertEquals(StickyChange.NONE, change("push", fast = false, touched = true, byApp = false))
        for (mode in listOf("none", null)) {
            assertEquals("mode $mode", StickyChange.NONE, change(mode, fast = false, touched = true, byApp = true))
        }
    }
}
