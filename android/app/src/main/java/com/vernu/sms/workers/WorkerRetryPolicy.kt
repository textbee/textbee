package com.vernu.sms.workers

// Retries network errors and transient server responses, up to MAX_ATTEMPTS runs.
object WorkerRetryPolicy {
    const val MAX_ATTEMPTS = 26

    // For a job that does not wait for a network. WorkManager counts its offline runs too, so the
    // limit is high: with even pauses this is about two weeks.
    const val MAX_ATTEMPTS_NO_NETWORK_WAIT = 500

    fun shouldRetry(
        responseCode: Int?, runAttemptCount: Int, noNetworkWait: Boolean = false, offline: Boolean = false,
    ): Boolean {
        if (noNetworkWait && offline && responseCode == null) return true
        val limit = if (noNetworkWait) MAX_ATTEMPTS_NO_NETWORK_WAIT else MAX_ATTEMPTS
        if (runAttemptCount + 1 >= limit) return false
        if (responseCode == null) return true
        return responseCode == 408 || responseCode == 429 || responseCode >= 500
    }
}
