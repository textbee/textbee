package com.vernu.sms.helpers

import com.vernu.sms.services.KeepAlive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StoreChannelTest {
    @Test
    fun removedLinksAreNull() {
        assertNull(ChannelLinks.home)
        assertNull(ChannelLinks.register)
        assertNull(ChannelLinks.dashboard)
        assertNull(ChannelLinks.account)
        assertNull(ChannelLinks.pricing)
        assertNull(ChannelLinks.quotaUpgrade)
        assertNull(ChannelLinks.docs)
        assertNull(ChannelLinks.community)
        assertNull(ChannelLinks.communityTitle)
        assertNull(ChannelLinks.smsPermissionGuide)
    }

    @Test
    fun supportIsAnEmail() {
        assertTrue(ChannelLinks.SUPPORT.startsWith("mailto:"))
    }

    @Test
    fun noUpdateCheckAndNoStickyService() {
        assertNull(UpdateNotifier.downloadUrl())
        assertFalse(KeepAlive.AVAILABLE)
    }

    @Test
    fun limitTextsHaveNoUpgradeWording() {
        assertEquals("Message limit reached.", ChannelLinks.sendLimitText)
        assertEquals("Device limit reached. Disable or delete another device to connect this one.", ChannelLinks.deviceLimitText)
    }

    @Test
    fun restrictedSettingsIntroIsNeutral() {
        val intro = SmsPermissionHelp.intro(restricted = true)
        assertEquals(ChannelLinks.restrictedSettingsIntro, intro)
        assertFalse(intro.contains("installed outside"))
    }
}
