package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiKeyMaskTest {
    @Test
    fun aNewKeyShowsItsFirst8AndLast4() {
        assertEquals("txb_9kQ2••••Zr4m", ApiKeyMask.format("txb_9kQ2abcd1234efgh5678ijklZr4m"))
    }

    @Test
    fun anOlderKeyShowsItsFirst8AndLast4() {
        assertEquals("63943b12••••9f0a", ApiKeyMask.format("63943b12-aaaa-bbbb-cccc-dddd00009f0a"))
    }

    @Test
    fun aKeyOf24ShowsTheFullFormat() {
        assertEquals("abcdefgh••••uvwx", ApiKeyMask.format("abcdefghijklmnopqrstuvwx"))
    }

    @Test
    fun aShortKeyShowsOnlyAShortStart() {
        assertEquals("abcd••••", ApiKeyMask.format("abcdefghijklmnopqrstuvw"))
        assertEquals("abcd••••", ApiKeyMask.format("abcdefghijklmnop"))
        assertEquals("abcd••••", ApiKeyMask.format("abcdefgh"))
        assertEquals("••••", ApiKeyMask.format("abcdefg"))
        assertEquals("••••", ApiKeyMask.format("a"))
    }

    @Test
    fun noKeyShowsNothing() {
        assertEquals("", ApiKeyMask.format(""))
    }

    @Test
    fun theFullKeyNeverShows() {
        for (length in 1..40) {
            val key = "k".repeat(length)
            assertNotEquals(key, ApiKeyMask.format(key))
            assertTrue(ApiKeyMask.format(key).count { it == 'k' } < length)
        }
    }

    @Test
    fun theFullFormatAlwaysHidesAtLeast12() {
        for (length in 24..64) {
            val shown = ApiKeyMask.format("k".repeat(length)).count { it == 'k' }
            assertTrue(length - shown >= 12)
        }
    }
}
