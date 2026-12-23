package com.vernu.sms.workers

// Retries network errors and transient server responses, up to MAX_ATTEMPTS runs.
object WorkerRetryPolicy {
    const val MAX_ATTEMPTS = 26

    // Without any network a run is no attempt, so it never ends the job
    fun shouldRetry(responseCode: Int?, runAttemptCount: Int, offline: Boolean = false): Boolean {
        if (responseCode == null && offline) return true
        if (runAttemptCount + 1 >= MAX_ATTEMPTS) return false
        if (responseCode == null) return true
        return responseCode == 408 || responseCode == 429 || responseCode >= 500
    }
}
