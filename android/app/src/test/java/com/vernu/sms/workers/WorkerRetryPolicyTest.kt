package com.vernu.sms.workers

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkerRetryPolicyTest {
    @Test
    fun retriesNetworkErrors() {
        assertTrue(WorkerRetryPolicy.shouldRetry(null, 0))
    }

    @Test
    fun retriesTransientResponses() {
        listOf(408, 429, 500, 502, 503).forEach {
            assertTrue("code $it", WorkerRetryPolicy.shouldRetry(it, 0))
        }
    }

    @Test
    fun doesNotRetryPermanentClientErrors() {
        listOf(400, 401, 403, 404, 422).forEach {
            assertFalse("code $it", WorkerRetryPolicy.shouldRetry(it, 0))
        }
    }

    @Test
    fun offlineRunsDoNotUseUpTheAttempts() {
        fun retry(code: Int?, count: Int, offline: Boolean) =
            WorkerRetryPolicy.shouldRetry(code, count, noNetworkWait = true, offline = offline)
        assertTrue(retry(null, 10_000, offline = true))
        // A week offline is about 350 runs; the first failures after it still retry
        assertTrue(retry(null, 350, offline = false))
        assertTrue(retry(500, 350, offline = false))
        assertFalse(retry(400, 0, offline = false))
        assertFalse(retry(500, WorkerRetryPolicy.MAX_ATTEMPTS_NO_NETWORK_WAIT - 1, offline = false))
        // A job that waits for a network keeps its limit
        assertFalse(WorkerRetryPolicy.shouldRetry(null, WorkerRetryPolicy.MAX_ATTEMPTS - 1, offline = true))
    }

    @Test
    fun stopsAfterMaxAttempts() {
        val lastAllowedRetry = WorkerRetryPolicy.MAX_ATTEMPTS - 2
        assertTrue(WorkerRetryPolicy.shouldRetry(500, lastAllowedRetry))
        assertFalse(WorkerRetryPolicy.shouldRetry(500, lastAllowedRetry + 1))
        assertFalse(WorkerRetryPolicy.shouldRetry(null, lastAllowedRetry + 1))
    }
}
