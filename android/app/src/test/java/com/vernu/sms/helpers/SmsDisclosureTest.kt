package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SmsDisclosureTest {
    @Test
    fun theTextIsWordForWord() {
        assertEquals("How textbee uses SMS", SmsDisclosure.TITLE)
        assertEquals(
            "textbee sends the text messages that you or your apps queue in your textbee account, from this phone's SIM. " +
                "Your carrier may charge for them. If you turn on receiving, textbee uploads incoming text messages " +
                "(sender number, message text and time) to your textbee account and to any webhooks you set up, even when " +
                "the app is closed. textbee also uploads the phone's SIM details (carrier and SIM name) so you can choose a SIM. " +
                "textbee does not read your existing message history.",
            SmsDisclosure.BODY,
        )
        assertEquals("Agree and continue", SmsDisclosure.AGREE)
        assertEquals("Not now", SmsDisclosure.NOT_NOW)
    }

    @Test
    fun shownOnlyBeforeAnSmsPermissionUntilAccepted() {
        assertTrue(SmsDisclosure.needed(false, listOf("android.permission.SEND_SMS")))
        assertTrue(SmsDisclosure.needed(false, listOf("android.permission.READ_PHONE_STATE", "android.permission.RECEIVE_SMS")))
        assertFalse(SmsDisclosure.needed(true, listOf("android.permission.SEND_SMS")))
        assertFalse(SmsDisclosure.needed(false, listOf("android.permission.READ_PHONE_STATE")))
        assertFalse(SmsDisclosure.needed(false, emptyList()))
    }
}
