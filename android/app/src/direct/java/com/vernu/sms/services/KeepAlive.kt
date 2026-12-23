package com.vernu.sms.services

import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import com.vernu.sms.AppConstants
import com.vernu.sms.helpers.DeviceConfig
import com.vernu.sms.helpers.DeviceHealth
import com.vernu.sms.helpers.RegistrationChecks
import com.vernu.sms.helpers.SharedPreferenceHelper

// Starts and stops the sticky notification service
object KeepAlive {
    private const val TAG = "KeepAlive"

    // This build has the service and its switch
    const val AVAILABLE = true

    val isRunning: Boolean get() = StickyNotificationService.running

    fun start(context: Context) {
        // Only on a connected phone whose user turned the sticky notification on
        val registered = RegistrationChecks.hasRegistration(
            SharedPreferenceHelper.getSharedPreferenceString(context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, ""),
            SharedPreferenceHelper.getSharedPreferenceString(context, AppConstants.SHARED_PREFS_API_KEY_KEY, "")
        )
        if (!DeviceHealth.shouldStartSticky(DeviceHealth.evaluate(context), registered)) {
            Log.i(TAG, "Sticky notification off or phone not connected, not starting service")
            return
        }
        val intent = Intent(context, StickyNotificationService::class.java)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        } catch (e: Exception) {
            // Android 12 and newer refuse a start from the background
            Log.w(TAG, "Could not start sticky notification service", e)
            return
        }
        Log.i(TAG, "Starting sticky notification service")
    }

    // Android can end the service while the poll alarm goes on. Android 12 and newer refuse this start
    // unless battery usage is unrestricted.
    fun restartForPolling(context: Context) {
        if (StickyNotificationService.running || DeviceConfig.pollIntervalSeconds(context) == 0) return
        start(context)
    }

    fun stop(context: Context) {
        PollAlarm.cancel(context)
        context.stopService(Intent(context, StickyNotificationService::class.java))
        Log.i(TAG, "Stopping sticky notification service")
    }
}
