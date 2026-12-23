package com.vernu.sms.helpers

import com.google.android.gms.common.ConnectionResult
import com.vernu.sms.dtos.HeartbeatInputDTO
import com.vernu.sms.dtos.RegisterDeviceInputDTO

// What one push token request gave. The server decides from it how messages reach the phone.
data class PushFacts(
    val token: String?,
    // The error name of the request, never a token
    val error: String?,
    // Raw value from Android, null when it could not be read
    val playServicesStatus: Int?,
) {
    // With a token the request is the same as before these fields existed
    fun applyTo(input: RegisterDeviceInputDTO) {
        if (token != null) {
            input.fcmToken = token
            return
        }
        input.pushUnavailable = true
        input.playServicesStatus = playServicesStatus
        input.pushTokenError = error
        input.pullCapable = true
    }

    fun applyTo(input: HeartbeatInputDTO) {
        if (token != null) {
            input.fcmToken = token
            return
        }
        input.pushUnavailable = true
        input.playServicesStatus = playServicesStatus
        input.pushTokenError = error
    }

    companion object {
        const val MAX_ERROR_CHARS = 200
        // The error name when no answer came within the time limit
        const val NO_ANSWER = "TimeoutException"

        // Names such as SERVICE_NOT_AVAILABLE; a token never looks like this
        private val FIREBASE_ERROR = Regex("[A-Z][A-Z0-9_]{3,59}")

        // The Firebase error name in the exception or its causes, else the class name of the deepest cause
        fun errorName(error: Throwable): String {
            val chain = generateSequence<Throwable>(error) { it.cause }.take(10).toList()
            val name = chain.firstNotNullOfOrNull { cause ->
                cause.message?.substringAfterLast(": ")?.trim()?.takeIf { FIREBASE_ERROR.matches(it) }
            } ?: chain.last().javaClass.simpleName
            return name.take(MAX_ERROR_CHARS)
        }

        // Firebase still returns a saved token when Play services is missing or turned off, but no push
        // can arrive. Not for "not genuine": push can work with a replacement of Play services.
        fun blocksPush(playServicesStatus: Int?): Boolean =
            playServicesStatus == ConnectionResult.SERVICE_MISSING || playServicesStatus == ConnectionResult.SERVICE_DISABLED

        // A heartbeat waits only a few seconds, so no token means no push only when Play services
        // cannot work. The server clears its token by the same rule.
        fun noPushAfterHeartbeat(stored: Boolean, facts: PushFacts): Boolean = when {
            facts.token != null -> false
            blocksPush(facts.playServicesStatus) || facts.playServicesStatus == ConnectionResult.SERVICE_INVALID -> true
            else -> stored
        }
    }
}
