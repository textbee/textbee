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
        assertTrue(OldApp.looksFor("com.example.app"))
        assertTrue(OldApp.looksFor("com.example.other"))
    }

    @Test
    fun aPickedDeviceOffersToRemoveTheOldApp() {
        assertEquals(Step.REMOVE, OldApp.stepAfterSignIn(true, addedHere = false, hadBefore = false, "device1"))
    }

    @Test
    fun aNewDeviceKeepsTheOldApp() {
        assertEquals(Step.KEEP, OldApp.stepAfterSignIn(false, addedHere = false, hadBefore = false, "device1"))
    }

    // Added by mistake, disconnected, then picked again: the old app may still do the work of another device
    @Test
    fun aDeviceAddedHereBeforeStillKeepsTheOldApp() {
        for (hadBefore in listOf(true, false)) {
            assertEquals(Step.KEEP, OldApp.stepAfterSignIn(true, addedHere = true, hadBefore, "device1"))
        }
    }

    // A build before the list of added devices may have added it by mistake
    @Test
    fun aSignInToADeviceThisAppHadSaysNothingAboutTheOldApp() {
        assertEquals(Step.NONE, OldApp.stepAfterSignIn(true, addedHere = false, hadBefore = true, "device1"))
    }

    @Test
    fun noStepShowsBeforeTheAppIsConnected() {
        assertEquals(Step.NONE, OldApp.stepAfterSignIn(true, addedHere = false, hadBefore = false, null))
        assertEquals(Step.NONE, OldApp.stepAfterSignIn(false, addedHere = false, hadBefore = false, ""))
    }

    @Test
    fun aSavedStepIsReadBackByName() {
        for (step in Step.values()) assertEquals(step, OldApp.stepNamed(step.name))
        for (name in listOf(null, "", "OTHER")) assertEquals(Step.NONE, OldApp.stepNamed(name))
    }

    @Test
    fun withoutTheOldAppNoStepShows() {
        for (step in Step.values()) {
            assertEquals(Step.NONE, OldApp.shownStep(step, found = false, canReplace = true, "device1"))
        }
    }

    @Test
    fun theOldAppStaysUntilThisPhoneCanReplaceIt() {
        assertEquals(Step.NONE, OldApp.shownStep(Step.REMOVE, found = true, canReplace = false, "device1"))
        assertEquals(Step.REMOVE, OldApp.shownStep(Step.REMOVE, found = true, canReplace = true, "device1"))
        for (canReplace in listOf(true, false)) {
            assertEquals(Step.KEEP, OldApp.shownStep(Step.KEEP, found = true, canReplace, "device1"))
        }
    }

    // The ID is the only thing that tells the user which device it is
    @Test
    fun removingIsNeverOfferedWithoutTheDeviceId() {
        for (id in listOf(null, "")) {
            assertEquals(Step.NONE, OldApp.shownStep(Step.REMOVE, found = true, canReplace = true, id))
        }
    }

    @Test
    fun theRemoveHintComparesTheDeviceIdAndSaysWhatToDoFirst() {
        assertEquals(
            "Open the old textbee app, named textbee.dev on your phone, and check its Device ID. If it is also device1, " +
                "you can remove the old app. First wait until it has sent its last messages, and turn on Receive SMS here if you need it.",
            OldApp.removeHint("device1")
        )
    }

    // The new app is called textbee, so "remove textbee.dev" can make a user remove the wrong one
    @Test
    fun everyTextSaysTheOldAppAndNoStore() {
        for (text in listOf(OldApp.MOVE_TITLE, OldApp.MOVE_STEPS.last(), OldApp.KEEP, OldApp.REMOVE, OldApp.NO_APP_INFO, OldApp.removeHint("device1"))) {
            assertTrue(text, Regex("the old (textbee )?app").containsMatchIn(text))
            assertFalse(text, text.contains("remove textbee", ignoreCase = true))
            assertFalse(text, text.contains("store", ignoreCase = true))
        }
    }
}
