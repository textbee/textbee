package com.vernu.sms.services

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import com.vernu.sms.AppConstants
import com.vernu.sms.helpers.ApiKeyStatus
import com.vernu.sms.helpers.DeviceConfig
import com.vernu.sms.helpers.HeartbeatManager
import com.vernu.sms.helpers.PullClient
import com.vernu.sms.helpers.RegistrationChecks
import com.vernu.sms.helpers.SharedPreferenceHelper

// Claims messages at the server's interval. An alarm, since a delay in the app stops while the CPU
// sleeps, and inexact, since exact ones need a permission.
object PollAlarm {
    // So a claim is never a moment too early for the minimum gap
    private const val MARGIN_MS = 1_000L

    // In Doze Android allows about 7 such alarms an hour. Spread out, they leave no long pause.
    const val IDLE_INTERVAL_MS = 9 * 60 * 1000L

    // 0 means no fast claims. A refused key can only get a 401; the heartbeat finds out when it works again.
    fun activeSeconds(
        configured: Int, pullEnabled: Boolean, gatewayEnabled: Boolean, registered: Boolean,
        keyRejected: Boolean, stickyOn: Boolean,
    ): Int = if (pullEnabled && gatewayEnabled && registered && !keyRejected && stickyOn) configured else 0

    fun delayMs(intervalSeconds: Int, minGapSeconds: Int, idle: Boolean, batteryUnrestricted: Boolean): Long {
        val delay = maxOf(intervalSeconds, minGapSeconds) * 1000L + MARGIN_MS
        return if (idle && !batteryUnrestricted) maxOf(delay, IDLE_INTERVAL_MS) else delay
    }

    fun activeSeconds(context: Context): Int = activeSeconds(
        configured = DeviceConfig.pollIntervalSeconds(context),
        pullEnabled = DeviceConfig.pullEnabled(context),
        gatewayEnabled = SharedPreferenceHelper.getSharedPreferenceBoolean(
            context, AppConstants.SHARED_PREFS_GATEWAY_ENABLED_KEY, false
        ),
        registered = RegistrationChecks.hasRegistration(
            SharedPreferenceHelper.getSharedPreferenceString(context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, ""),
            SharedPreferenceHelper.getSharedPreferenceString(context, AppConstants.SHARED_PREFS_API_KEY_KEY, "")
        ),
        keyRejected = ApiKeyStatus.rejectedAt(context) > 0L,
        stickyOn = SharedPreferenceHelper.getSharedPreferenceBoolean(
            context, AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY, false
        ),
    )

    /** Sets the next alarm, or ends the series. Returns true when a claim is due now. */
    fun next(context: Context): Boolean {
        val seconds = activeSeconds(context)
        if (seconds == 0) {
            cancel(context)
            return false
        }
        val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val delay = delayMs(
            seconds, DeviceConfig.claimMinGapSeconds(context),
            idle = power?.isDeviceIdleMode == true,
            batteryUnrestricted = power?.isIgnoringBatteryOptimizations(context.packageName) == true,
        )
        alarms(context)?.setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + delay, alarmIntent(context)
        )
        HeartbeatManager.sendDirectIfDue(context)
        KeepAlive.restartForPolling(context)
        return true
    }

    fun cancel(context: Context) {
        alarms(context)?.cancel(alarmIntent(context))
    }

    private fun alarms(context: Context) = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager

    private fun alarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context, 0, Intent(context, PollAlarmReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
}

// In the manifest, so the alarm also works after Android ended the app
class PollAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        if (!PollAlarm.next(app)) return
        // Android keeps the app and the CPU running until finish()
        val pending = goAsync()
        Thread {
            try {
                PullClient.claimBlocking(app, PullClient.POLL)
            } finally {
                pending.finish()
            }
        }.start()
    }
}

// Runs with the sticky service and starts or ends the alarms when a condition changes.
// Sets no alarm on a phone with push. Main thread only.
class PollTimer(private val context: Context) {
    companion object {
        private const val TAG = "PollTimer"

        private val WATCHED_KEYS = setOf(
            AppConstants.SHARED_PREFS_CONFIG_POLL_INTERVAL_SECONDS_KEY,
            AppConstants.SHARED_PREFS_CONFIG_PULL_KEY,
            AppConstants.SHARED_PREFS_GATEWAY_ENABLED_KEY,
            AppConstants.SHARED_PREFS_DEVICE_ID_KEY,
            AppConstants.SHARED_PREFS_API_KEY_KEY,
            AppConstants.SHARED_PREFS_API_KEY_REJECTED_AT_KEY,
        )
    }

    private var started = false
    private var receiving = false
    private var seconds = 0

    // Back to the short interval as soon as Doze ends
    private val dozeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = claim()
    }

    // Held here because SharedPreferences keeps only a weak reference
    private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key in WATCHED_KEYS) update()
    }

    fun start() {
        if (started) return
        started = true
        SharedPreferenceHelper.preferences(context).registerOnSharedPreferenceChangeListener(listener)
        update()
    }

    // The alarm stays when Android ends the service; KeepAlive.stop cancels it
    fun stop() {
        if (!started) return
        started = false
        SharedPreferenceHelper.preferences(context).unregisterOnSharedPreferenceChangeListener(listener)
        stopListening()
    }

    private fun update() {
        val wanted = PollAlarm.activeSeconds(context)
        if (!started || wanted == seconds) return
        seconds = wanted
        if (wanted > 0) listen() else stopListening()
        claim()
    }

    private fun claim() {
        if (PollAlarm.next(context)) PullClient.claimNow(context, PullClient.POLL)
    }

    private fun listen() {
        if (receiving) return
        ContextCompat.registerReceiver(
            context, dozeReceiver, IntentFilter(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        receiving = true
    }

    private fun stopListening() {
        if (!receiving) return
        receiving = false
        try {
            context.unregisterReceiver(dozeReceiver)
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "Receiver was not registered: ${e.message}")
        }
    }
}
