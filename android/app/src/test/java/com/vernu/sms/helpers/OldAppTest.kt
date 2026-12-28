package com.vernu.sms.helpers

import com.vernu.sms.helpers.OldApp.Step
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OldAppTest {
    @Test
    fun theOldAppNeverLooksForItself() {
        assertFalse(OldApp.looksFor("com.vernu.sms"))
        assertFalse(OldApp.looksFor("com.vernu.sms.dev"))
    }

    @Test
    fun anyOtherPackageLooksForTheOldApp() {
        assertTrue(OldApp.looksFor("app.textbee"))
        assertTrue(OldApp.looksFor("com.example.other"))
    }

    @Test
    fun aPickedDeviceOffersToRemoveTheOldApp() {
        for (previous in listOf(null, "", "device2")) {
            assertEquals(Step.REMOVE, OldApp.stepAfterSignIn(true, false, previous, "device1"))
        }
    }

    @Test
    fun aNewDeviceKeepsTheOldApp() {
        for (previous in listOf(null, "", "device2")) {
            assertEquals(Step.KEEP, OldApp.stepAfterSignIn(false, false, previous, "device1"))
        }
    }

    // Added by mistake, disconnected, then picked again: the old app may still do the work of another device
    @Test
    fun aDeviceAddedHereBeforeStillKeepsTheOldApp() {
        for (previous in listOf(null, "", "device1", "device2")) {
            assertEquals(Step.KEEP, OldApp.stepAfterSignIn(true, true, previous, "device1"))
        }
    }

    // A build before the list of added devices may have added it by mistake
    @Test
    fun aSignInToTheDeviceThisAppHadSaysNothingAboutTheOldApp() {
        assertEquals(Step.NONE, OldApp.stepAfterSignIn(true, false, "device1", "device1"))
    }

    @Test
    fun noStepShowsBeforeTheAppIsConnected() {
        assertEquals(Step.NONE, OldApp.stepAfterSignIn(true, false, null, null))
        assertEquals(Step.NONE, OldApp.stepAfterSignIn(false, false, null, ""))
    }

    @Test
    fun withoutTheOldAppNoStepShows() {
        for (step in Step.values()) {
            assertEquals(Step.NONE, OldApp.shownStep(step, found = false, canSend = true))
        }
    }

    @Test
    fun theOldAppStaysUntilThisPhoneCanSend() {
        assertEquals(Step.NONE, OldApp.shownStep(Step.REMOVE, found = true, canSend = false))
        assertEquals(Step.REMOVE, OldApp.shownStep(Step.REMOVE, found = true, canSend = true))
        for (canSend in listOf(true, false)) {
            assertEquals(Step.KEEP, OldApp.shownStep(Step.KEEP, found = true, canSend = canSend))
        }
    }

    @Test
    fun theRemoveHintNamesTheDeviceAndSaysWhatToDoFirst() {
        assertEquals(
            "If \"Pixel 7\" is the device you used in textbee.dev, you can remove that app. First turn on Receive SMS " +
                "here if you need it, and wait until textbee.dev has sent its last messages. Then tap Uninstall on the next screen.",
            OldApp.removeHint("Pixel 7")
        )
        for (name in listOf(null, "", " ")) {
            assertTrue(OldApp.removeHint(name).startsWith("If this is the device you used in textbee.dev,"))
        }
    }

    @Test
    fun everyTextNamesTheOldAppAndNoStore() {
        for (text in listOf(OldApp.FOUND, OldApp.KEEP, OldApp.REMOVE, OldApp.NO_APP_INFO, OldApp.removeHint("Pixel 7"))) {
            assertTrue(text, text.contains("textbee.dev"))
            assertFalse(text, text.contains("store", ignoreCase = true))
        }
    }
}
