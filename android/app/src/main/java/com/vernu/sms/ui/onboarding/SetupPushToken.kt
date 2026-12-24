package com.vernu.sms.ui.onboarding

import com.vernu.sms.helpers.PushFacts
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async

// Asks for the push token while the user is still busy with a setup attempt. Main thread only.
class SetupPushToken(private val scope: CoroutineScope) {
    private var request: Deferred<PushFacts>? = null

    /** A new attempt: asks again, unless a request still runs. */
    fun start(ask: suspend () -> PushFacts): Deferred<PushFacts> =
        request?.takeIf { it.isActive } ?: scope.async { ask() }.also { request = it }

    /** The result of this attempt, with or without a token. Used once, so "Try again" asks again. */
    suspend fun take(ask: suspend () -> PushFacts): PushFacts {
        val current = request ?: start(ask)
        return current.await().also { if (request === current) request = null }
    }
}
