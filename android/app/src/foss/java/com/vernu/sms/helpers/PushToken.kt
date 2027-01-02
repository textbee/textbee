package com.vernu.sms.helpers

import android.content.Context

// This build has no push code. It tells the server so, and the server lets the phone ask for its messages.
object PushToken {
    const val AVAILABLE = false

    // No Play services status: this build does not look for them
    val FACTS = PushFacts(token = null, error = "PUSH_NOT_IN_BUILD", playServicesStatus = null)

    fun get(context: Context, onDone: (String?) -> Unit) = onDone(null)

    fun delete(context: Context) {}

    suspend fun request(context: Context): PushFacts = FACTS

    fun readBlocking(context: Context, seconds: Long): PushFacts = FACTS

    fun playServicesStatus(context: Context): Int? = null
}
