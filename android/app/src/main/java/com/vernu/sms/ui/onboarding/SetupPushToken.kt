package com.vernu.sms.ui.onboarding

import android.content.Context
import android.os.SystemClock
import com.vernu.sms.helpers.PushFacts
import com.vernu.sms.helpers.PushToken
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async

// One push token request per setup, so a phone where Google does not answer waits only once
class SetupPushToken(private val scope: CoroutineScope) {
    companion object {
        const val KEEP_NO_TOKEN_MS = 5 * 60 * 1000L

        // Null facts mean the request still runs
        fun reusable(facts: PushFacts?, ageMs: Long): Boolean =
            facts == null || facts.token != null || ageMs in 0 until KEEP_NO_TOKEN_MS
    }

    private var request: Deferred<PushFacts>? = null
    private var facts: PushFacts? = null
    private var doneAtMs = 0L

    /** The running request, its recent result, or a new request. Main thread only. */
    fun start(context: Context): Deferred<PushFacts> {
        val current = request
        if (current != null && reusable(facts, SystemClock.elapsedRealtime() - doneAtMs)) return current
        facts = null
        val app = context.applicationContext
        return scope.async {
            PushToken.request(app).also {
                facts = it
                doneAtMs = SystemClock.elapsedRealtime()
            }
        }.also { request = it }
    }
}
