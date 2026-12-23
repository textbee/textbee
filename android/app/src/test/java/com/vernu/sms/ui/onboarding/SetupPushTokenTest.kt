package com.vernu.sms.ui.onboarding

import com.vernu.sms.helpers.PushFacts
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class SetupPushTokenTest {
    private val noToken = PushFacts(null, PushFacts.NO_ANSWER, 0)
    private val token = PushFacts("t", null, 0)
    private var asked = 0

    private fun answer(facts: PushFacts): suspend () -> PushFacts = { asked++; facts }

    @Test
    fun theLastStepUsesTheResultOfItsOwnAttempt() = runBlocking {
        for (facts in listOf(token, noToken)) {
            asked = 0
            val setup = SetupPushToken(this)
            setup.start(answer(facts)).await()
            assertEquals(facts, setup.take(answer(token)))
            assertEquals(1, asked)
        }
    }

    @Test
    fun tryAgainAfterAFailedTokenAsksAgain() = runBlocking {
        val setup = SetupPushToken(this)
        setup.start(answer(noToken))
        assertEquals(noToken, setup.take(answer(token)))
        assertEquals(token, setup.take(answer(token)))
        assertEquals(2, asked)
    }

    @Test
    fun aNewAttemptAsksAgainUnlessARequestRuns() = runBlocking {
        val setup = SetupPushToken(this)
        setup.start(answer(noToken)).await()
        setup.start(answer(token)).await()
        assertEquals(2, asked)

        val google = CompletableDeferred<PushFacts>()
        val running = SetupPushToken(this)
        running.start { google.await() }
        running.start(answer(noToken))
        google.complete(token)
        assertEquals(token, running.take(answer(noToken)))
        assertEquals(2, asked)
    }
}
