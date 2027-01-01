package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RatingRequestTest {
    private val play = "com.android.vending"
    private val hour = 60 * 60 * 1000L

    @Test
    fun onlyTheTextbeeAppFromGooglePlayCanBeRated() {
        assertTrue(RatingRequest.canRate(true, "app.textbee", play))
    }

    @Test
    fun theWebsiteBuildCannotBeRated() {
        assertFalse(RatingRequest.canRate(false, "app.textbee", play))
    }

    @Test
    fun anAppFromAFileCannotBeRated() {
        for (installer in listOf(null, "", "com.google.android.packageinstaller", "com.android.chrome")) {
            assertFalse("$installer", RatingRequest.canRate(true, "app.textbee", installer))
        }
    }

    @Test
    fun anAppBuiltBySomeoneElseCannotBeRated() {
        for (name in listOf("com.vernu.sms", "com.vernu.sms.dev", "com.example.gateway")) {
            assertFalse(name, RatingRequest.canRate(true, name, play))
        }
    }

    @Test
    fun asksTheServerAtMostOnceAnHour() {
        val now = 1_800_000_000_000L
        assertTrue(RatingRequest.isDue(now, 0L))
        assertFalse(RatingRequest.isDue(now, now))
        assertFalse(RatingRequest.isDue(now, now - hour + 1))
        assertTrue(RatingRequest.isDue(now, now - hour))
    }

    @Test
    fun aClockSetBackDoesNotBlockTheRequest() {
        assertTrue(RatingRequest.isDue(1_000L, 2_000L))
    }

    @Test
    fun aMissingSettingMeansOff() {
        assertEquals(false, DeviceConfig.parse(null).ratingRequestEnabled)
    }
}
