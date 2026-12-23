package com.vernu.sms.ui.onboarding

import com.vernu.sms.helpers.PushFacts
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SetupPushTokenTest {
    private val noToken = PushFacts(null, PushFacts.NO_ANSWER, 0)

    @Test
    fun aRunningRequestAndATokenAreReused() {
        assertTrue(SetupPushToken.reusable(null, Long.MAX_VALUE))
        assertTrue(SetupPushToken.reusable(PushFacts("t", null, 0), Long.MAX_VALUE))
    }

    @Test
    fun noTokenIsReusedForAFewMinutes() {
        assertTrue(SetupPushToken.reusable(noToken, 0))
        assertTrue(SetupPushToken.reusable(noToken, SetupPushToken.KEEP_NO_TOKEN_MS - 1))
        assertFalse(SetupPushToken.reusable(noToken, SetupPushToken.KEEP_NO_TOKEN_MS))
    }
}
