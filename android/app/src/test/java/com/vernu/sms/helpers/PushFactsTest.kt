package com.vernu.sms.helpers

import com.google.gson.Gson
import com.google.gson.JsonParser
import com.vernu.sms.dtos.HeartbeatInputDTO
import com.vernu.sms.dtos.RegisterDeviceInputDTO
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeoutException

class PushFactsTest {
    private val gson = Gson()
    private val noToken = PushFacts(null, "SERVICE_NOT_AVAILABLE", 1)

    private fun registration(facts: PushFacts) = gson.toJson(RegisterDeviceInputDTO().apply { facts.applyTo(this) })
    private fun heartbeat(facts: PushFacts) = gson.toJson(HeartbeatInputDTO().apply { facts.applyTo(this) })

    @Test
    fun aRequestWithATokenCarriesNothingNew() {
        for (status in listOf(0, 2, 9, null)) {
            assertEquals("""{"fcmToken":"t"}""", registration(PushFacts("t", null, status)))
            assertEquals("""{"fcmToken":"t"}""", heartbeat(PushFacts("t", null, status)))
        }
    }

    @Test
    fun aRequestWithoutATokenCarriesTheRawFacts() {
        assertEquals(
            JsonParser.parseString("""{"pushUnavailable":true,"playServicesStatus":1,"pushTokenError":"SERVICE_NOT_AVAILABLE","pullCapable":true}"""),
            JsonParser.parseString(registration(noToken))
        )
        // The heartbeat sets pullCapable itself
        assertEquals(
            JsonParser.parseString("""{"pushUnavailable":true,"playServicesStatus":1,"pushTokenError":"SERVICE_NOT_AVAILABLE"}"""),
            JsonParser.parseString(heartbeat(noToken))
        )
    }

    @Test
    fun theErrorIsTheFirebaseNameOrTheClass() {
        assertEquals("SERVICE_NOT_AVAILABLE",
            PushFacts.errorName(ExecutionException(IOException("SERVICE_NOT_AVAILABLE"))))
        assertEquals("MISSING_INSTANCEID_SERVICE",
            PushFacts.errorName(IOException("java.util.concurrent.ExecutionException: java.io.IOException: MISSING_INSTANCEID_SERVICE")))
        assertEquals("PLAY_SERVICES_STATUS_3", PushFacts.errorName(IOException("PLAY_SERVICES_STATUS_3")))
        assertEquals(PushFacts.NO_ANSWER, PushFacts.errorName(TimeoutException("Timed out waiting for Task")))
        assertEquals("IllegalStateException", PushFacts.errorName(RuntimeException("x", IllegalStateException("Default app is missing"))))
        assertEquals("IOException", PushFacts.errorName(IOException()))
    }

    @Test
    fun aMessageWithATokenIsNeverReported() {
        assertEquals("IOException", PushFacts.errorName(IOException("bad token: dGVzdA:APA91bExample_Token-123")))
    }

    @Test
    fun onlyMissingOrDisabledPlayServicesOverrulesASavedToken() {
        assertTrue(PushFacts.blocksPush(1))
        assertTrue(PushFacts.blocksPush(3))
        for (status in listOf(null, 0, 2, 9, 18)) assertFalse("status $status", PushFacts.blocksPush(status))
    }

    @Test
    fun aSlowHeartbeatDoesNotMeanNoPush() {
        for (status in listOf(null, 0, 2, 18)) for (stored in listOf(true, false)) {
            assertEquals("status $status", stored,
                PushFacts.noPushAfterHeartbeat(stored, PushFacts(null, PushFacts.NO_ANSWER, status)))
        }
        for (status in listOf(1, 3, 9)) {
            assertTrue("status $status", PushFacts.noPushAfterHeartbeat(false, PushFacts(null, "X", status)))
        }
        assertFalse(PushFacts.noPushAfterHeartbeat(true, PushFacts("t", null, 0)))
    }

    @Test
    fun theServerAnswerTellsAMissingKeyFromOff() {
        fun answer(json: String) = PushState.answerOf(JsonParser.parseString(json))
        assertEquals(PullAnswer.ON, answer("""{"pullEnabled":true}"""))
        assertEquals(PullAnswer.OFF, answer("""{"pullEnabled":false}"""))
        assertEquals(PullAnswer.MISSING, answer("""{"recoveryPollEnabled":true}"""))
        assertEquals(PullAnswer.MISSING, answer("[]"))
        assertEquals(PullAnswer.MISSING, PushState.answerOf(null))
    }
}
