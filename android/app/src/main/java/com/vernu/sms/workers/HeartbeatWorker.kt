package com.vernu.sms.workers

import android.content.Context
import android.util.Log
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.vernu.sms.AppConstants
import com.vernu.sms.helpers.HeartbeatHelper
import com.vernu.sms.helpers.HeartbeatManager
import com.vernu.sms.helpers.PullClient
import com.vernu.sms.helpers.PushState
import com.vernu.sms.helpers.SharedPreferenceHelper
import com.vernu.sms.services.KeepAlive

class HeartbeatWorker(context: Context, workerParams: WorkerParameters) : Worker(context, workerParams) {
    companion object {
        private const val TAG = "HeartbeatWorker"
        const val KEY_ONE_SHOT = "one_shot"

        // For periodic and one-shot runs: a cancelled job or a device off the gateway queues nothing
        fun reschedulesAfterRun(stopped: Boolean, eligible: Boolean): Boolean = !stopped && eligible

        // About 3 hours of growing pauses; the periodic job goes on after that
        const val MAX_FIRST_TRIES = 11

        // A phone without push gets no messages before a reply says how
        fun retriesFirst(oneShot: Boolean, ok: Boolean, serverMustKnow: Boolean, runAttemptCount: Int): Boolean =
            oneShot && !ok && serverMustKnow && runAttemptCount + 1 < MAX_FIRST_TRIES
    }

    override fun doWork(): Result {
        val context = applicationContext
        val oneShot = inputData.getBoolean(KEY_ONE_SHOT, false)

        val heartbeatOk = runHeartbeat(context)
        if (!heartbeatOk) {
            Log.w(TAG, if (oneShot) "One-shot heartbeat failed, the periodic one reports the change later"
                else "Heartbeat failed, the next periodic run sends it again")
        }
        // The periodic run is also the claim timer; a one-shot never claims
        if (!oneShot) PullClient.claimBlocking(context, "timer")

        val eligible = HeartbeatHelper.isDeviceEligibleForHeartbeat(context)
        if (eligible) KeepAlive.restartForPolling(context)
        // Last: a new period from the reply replaces the periodic job, which may stop this run
        if (reschedulesAfterRun(isStopped, eligible)) HeartbeatManager.scheduleHeartbeat(context, afterRun = true)
        val serverMustKnow = PushState.waitsForFirstReply(context) || PushState.lostPush(context)
        if (retriesFirst(oneShot, heartbeatOk, serverMustKnow, runAttemptCount)) return Result.retry()
        // The periodic job never retries: a backoff would also hold back the claim timer
        return Result.success()
    }

    // False only when a heartbeat was sent and failed
    private fun runHeartbeat(context: Context): Boolean {
        if (!HeartbeatHelper.isDeviceEligibleForHeartbeat(context)) {
            Log.d(TAG, "Device not eligible for heartbeat, skipping")
            return true
        }

        val deviceId = SharedPreferenceHelper.getSharedPreferenceString(
            context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, ""
        ) ?: ""
        val apiKey = SharedPreferenceHelper.getSharedPreferenceString(
            context, AppConstants.SHARED_PREFS_API_KEY_KEY, ""
        ) ?: ""
        return HeartbeatHelper.sendHeartbeat(context, deviceId, apiKey)
    }
}
