package com.vernu.sms.helpers

import com.google.gson.Gson
import com.google.gson.JsonParser
import com.vernu.sms.dtos.HeartbeatInputDTO
import com.vernu.sms.dtos.RegisterDeviceInputDTO
import com.vernu.sms.services.KeepAlive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FossChannelTest {
    private val gson = Gson()

    @Test
    fun noUpdateCheckAndNoDownloadLink() {
        assertNull(UpdateNotifier.downloadUrl())
        val links = listOfNotNull(
            ChannelLinks.home, ChannelLinks.register, ChannelLinks.dashboard, ChannelLinks.account, ChannelLinks.pricing,
            ChannelLinks.docs, ChannelLinks.community, ChannelLinks.smsPermissionGuide, ChannelLinks.SUPPORT,
        )
        links.forEach { assertFalse(it, it.contains("download")) }
    }

    @Test
    fun hasTheStickyServiceAndNoPush() {
        assertTrue(KeepAlive.AVAILABLE)
        assertFalse(PushToken.AVAILABLE)
    }

    @Test
    fun aRegistrationSaysThatTheBuildHasNoPush() {
        val input = RegisterDeviceInputDTO().apply { PushToken.FACTS.applyTo(this) }
        assertEquals(
            JsonParser.parseString("""{"pushUnavailable":true,"pushTokenError":"PUSH_NOT_IN_BUILD","pullCapable":true}"""),
            JsonParser.parseString(gson.toJson(input))
        )
    }

    @Test
    fun aHeartbeatSaysThatTheBuildHasNoPush() {
        val input = HeartbeatInputDTO().apply { PushToken.FACTS.applyTo(this) }
        assertEquals(
            JsonParser.parseString("""{"pushUnavailable":true,"pushTokenError":"PUSH_NOT_IN_BUILD"}"""),
            JsonParser.parseString(gson.toJson(input))
        )
    }

    // The status is unknown, not "missing": the phone can have Play services
    @Test
    fun theFactsDoNotReportMissingPlayServices() {
        assertNull(PushToken.FACTS.playServicesStatus)
        assertFalse(PushFacts.blocksPush(PushToken.FACTS.playServicesStatus))
    }

    // Also on a phone with Play services, or right after this build replaced one with push
    @Test
    fun pushIsAlwaysBlocked() {
        for (status in listOf(null, 0, 1)) assertTrue("status $status", PushState.blocked(status))
    }

    @Test
    fun restrictedSettingsIntroIsNeutral() {
        val intro = SmsPermissionHelp.intro(restricted = true)
        assertEquals(ChannelLinks.restrictedSettingsIntro, intro)
        assertFalse(intro.contains("installed outside"))
    }
}
