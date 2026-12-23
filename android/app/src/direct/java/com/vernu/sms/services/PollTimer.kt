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
import com.vernu.sms.helpers.PullClient
import com.vernu.sms.helpers.RegistrationChecks
import com.vernu.sms.helpers.SharedPreferenceHelper

// Claims messages at the server's interval while the sticky service runs. Does nothing without an
// interval, so a phone with push sets no alarm. An alarm, since a delay in the app stops while the
// CPU sleeps, and inexact, since exact ones need a permission. Main thread only.
class PollTimer(private val context: Context) {
    companion object {
        private const val TAG = "PollTimer"
        private const val ACTION_POLL = "com.vernu.sms.POLL"

        // So a claim is never a moment too early for the minimum gap
        private const val MARGIN_MS = 1_000L

        // In Doze Android allows about 7 such alarms an hour. Spread out, they leave no long pause.
        const val IDLE_INTERVAL_MS = 9 * 60 * 1000L

        private val WATCHED_KEYS = setOf(
            AppConstants.SHARED_PREFS_CONFIG_POLL_INTERVAL_SECONDS_KEY,
            AppConstants.SHARED_PREFS_CONFIG_PULL_KEY,
            AppConstants.SHARED_PREFS_GATEWAY_ENABLED_KEY,
            AppConstants.SHARED_PREFS_DEVICE_ID_KEY,
            AppConstants.SHARED_PREFS_API_KEY_KEY,
            AppConstants.SHARED_PREFS_API_KEY_REJECTED_AT_KEY,
        )

        // 0 means no fast claims. A refused key can only get a 401; the heartbeat finds out when it works again.
        fun activeSeconds(
            configured: Int, pullEnabled: Boolean, gatewayEnabled: Boolean, registered: Boolean, keyRejected: Boolean,
        ): Int = if (pullEnabled && gatewayEnabled && registered && !keyRejected) configured else 0

        fun delayMs(intervalSeconds: Int, minGapSeconds: Int, idle: Boolean, batteryUnrestricted: Boolean): Long {
            val delay = maxOf(intervalSeconds, minGapSeconds) * 1000L + MARGIN_MS
            return if (idle && !batteryUnrestricted) maxOf(delay, IDLE_INTERVAL_MS) else delay
        }
    }

    private var started = false
    private var receiving = false
    private var seconds = 0

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = tick()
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

    fun stop() {
        if (!started) return
        started = false
        SharedPreferenceHelper.preferences(context).unregisterOnSharedPreferenceChangeListener(listener)
        cancel()
    }

    private fun update() {
        if (started && readSeconds() != seconds) tick()
    }

    // The next alarm first, so a failed claim cannot end the series. The alarm keeps the CPU awake
    // until this returns, and PullClient then holds its own wakelock.
    private fun tick() {
        if (!started) return
        seconds = readSeconds()
        if (seconds == 0) {
            cancel()
            return
        }
        listen()
        schedule()
        PullClient.claimNow(context, PullClient.POLL)
    }

    private fun listen() {
        if (receiving) return
        val filter = IntentFilter(ACTION_POLL).apply {
            // Back to the short interval as soon as Doze ends
            addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED)
        }
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        receiving = true
    }

    private fun schedule() {
        val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val delay = delayMs(
            seconds, DeviceConfig.claimMinGapSeconds(context),
            idle = power?.isDeviceIdleMode == true,
            batteryUnrestricted = power?.isIgnoringBatteryOptimizations(context.packageName) == true,
        )
        alarms()?.setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + delay, alarmIntent()
        )
    }

    private fun cancel() {
        seconds = 0
        if (!receiving) return
        receiving = false
        alarms()?.cancel(alarmIntent())
        try {
            context.unregisterReceiver(receiver)
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "Receiver was not registered: ${e.message}")
        }
    }

    private fun alarms() = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager

    private fun alarmIntent(): PendingIntent = PendingIntent.getBroadcast(
        context, 0, Intent(ACTION_POLL).setPackage(context.packageName),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    private fun readSeconds(): Int = activeSeconds(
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
    )
}
