package com.vernu.sms.services

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import com.vernu.sms.AppConstants
import com.vernu.sms.helpers.ApiKeyStatus
import com.vernu.sms.helpers.DeviceConfig
import com.vernu.sms.helpers.PullClient
import com.vernu.sms.helpers.RegistrationChecks
import com.vernu.sms.helpers.SharedPreferenceHelper
import java.util.concurrent.atomic.AtomicBoolean

// Claims messages at the server's interval. An alarm, since a delay in the app stops while the CPU
// sleeps, and inexact, since exact ones need a permission. Each alarm checks every condition and
// sets the next one, so a series ends by itself.
object PollAlarm {
    // So a claim is never a moment too early for the minimum gap
    private const val MARGIN_MS = 1_000L

    // In Doze Android allows about 7 such alarms an hour. Spread out, they leave no long pause.
    const val IDLE_INTERVAL_MS = 9 * 60 * 1000L

    // Until this uptime the alarm of this process is on its way, 0 when there is none
    @Volatile
    private var setUntilMs = 0L

    // When the alarm on its way is planned for
    @Volatile
    private var plannedMs = 0L

    // 0 means no fast claims. A refused key can only get a 401; the heartbeat finds out when it works again.
    fun activeSeconds(
        configured: Int, pullEnabled: Boolean, gatewayEnabled: Boolean, registered: Boolean,
        keyRejected: Boolean, stickyOn: Boolean,
    ): Int = if (pullEnabled && gatewayEnabled && registered && !keyRejected && stickyOn) configured else 0

    fun delayMs(
        intervalSeconds: Int, minGapSeconds: Int, nextClaimInMs: Long, idle: Boolean, batteryUnrestricted: Boolean,
    ): Long {
        val delay = maxOf(maxOf(intervalSeconds, minGapSeconds) * 1000L, nextClaimInMs) + MARGIN_MS
        return if (idle && !batteryUnrestricted) maxOf(delay, IDLE_INTERVAL_MS) else delay
    }

    // True when no alarm is on its way, or when it was planned for a sleeping phone or a longer interval
    // and one set now would come sooner. A regular alarm always comes before one set now.
    fun needsNew(nowMs: Long, setUntilMs: Long, plannedMs: Long, delayMs: Long): Boolean =
        nowMs >= setUntilMs || nowMs + delayMs < plannedMs

    /** Starts the series unless it runs at the right pace. Never claims, so a claim reply can call it. */
    fun ensure(context: Context) {
        val seconds = activeSeconds(context)
        if (seconds == 0 || needsNew(SystemClock.elapsedRealtime(), setUntilMs, plannedMs, delayMs(context, seconds))) next(context)
    }

    /** Sets the next alarm. Returns false when a condition is gone, and the series ends. */
    fun next(context: Context): Boolean {
        val seconds = activeSeconds(context)
        if (seconds == 0) {
            setUntilMs = 0L
            return false
        }
        val delay = delayMs(context, seconds)
        val now = SystemClock.elapsedRealtime()
        alarms(context)?.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, now + delay, alarmIntent(context))
        // Android may run an inexact alarm late by most of its delay
        setUntilMs = now + 2 * delay
        plannedMs = now + delay
        return true
    }

    private fun delayMs(context: Context, seconds: Int): Long {
        val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        return delayMs(
            seconds, DeviceConfig.claimMinGapSeconds(context), PullClient.nextClaimInMs(context),
            idle = power?.isDeviceIdleMode == true,
            batteryUnrestricted = power?.isIgnoringBatteryOptimizations(context.packageName) == true,
        )
    }

    fun cancel(context: Context) {
        setUntilMs = 0L
        alarms(context)?.cancel(alarmIntent(context))
    }

    private fun activeSeconds(context: Context): Int = activeSeconds(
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

    private fun alarms(context: Context) = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager

    private fun alarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context, 0, Intent(context, PollAlarmReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
}

// In the manifest, so the alarm also works after Android ended the app
class PollAlarmReceiver : BroadcastReceiver() {
    companion object {
        // Android reports an app that holds a background broadcast for 60 seconds as not responding
        private const val MAX_RUN_MS = 50_000L
    }

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        if (!PollAlarm.next(app)) return
        // Android keeps the app and the CPU running until finish()
        val pending = goAsync()
        val finished = AtomicBoolean(false)
        val finish = { if (finished.compareAndSet(false, true)) pending.finish() }
        val timeout = Handler(Looper.getMainLooper())
        timeout.postDelayed({ finish() }, MAX_RUN_MS)
        Thread {
            try {
                PullClient.claimBlocking(app, PullClient.POLL)
            } finally {
                timeout.removeCallbacksAndMessages(null)
                finish()
            }
        }.start()
    }
}
