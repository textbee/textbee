package com.vernu.sms.helpers

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.vernu.sms.AppConstants
import com.vernu.sms.services.KeepAlive

// Claims messages at the server's interval while a screen of the app is visible. For a phone without
// push whose build has no sticky service, or whose sticky notification is off. The server cannot do
// this: it has no way to reach such a phone. A phone with push gets no interval, so nothing runs there.
object OpenAppChecks : Application.ActivityLifecycleCallbacks {
    // So a claim is never a moment too early for the minimum gap
    private const val MARGIN_MS = 1_000L

    private val handler by lazy { Handler(Looper.getMainLooper()) }
    private val check = Runnable { claim() }

    // Both are used on the main thread only
    private var context: Context? = null
    private var visibleScreens = 0

    // Uptime clock of the last check from here. A network error forgets the last claim, so that the next
    // event may claim at once; closing and opening the app must not be such an event.
    private var lastCheckAt: Long? = null

    /**
     * Time until the next claim, counted from the last claim of any kind, so checks never add up.
     * [sinceCheckMs]: since the last check from here, null for none.
     */
    fun delayMs(nowMs: Long, lastClaimMs: Long, intervalMs: Long, serverWaitMs: Long, sinceCheckMs: Long? = null): Long {
        // A last claim in the future can only come from a clock change
        val sinceLast = (nowMs - lastClaimMs).takeIf { it >= 0 } ?: intervalMs
        val afterCheck = if (sinceCheckMs == null) 0L else intervalMs - sinceCheckMs
        return maxOf(intervalMs - sinceLast, afterCheck, maxOf(serverWaitMs, 0L))
    }

    /** The server config, the sticky switch or the state of the key changed. Any thread. */
    fun changed() {
        handler.post { if (visibleScreens > 0) plan() }
    }

    override fun onActivityStarted(activity: Activity) {
        context = activity.applicationContext
        if (visibleScreens++ == 0) plan()
    }

    override fun onActivityStopped(activity: Activity) {
        visibleScreens = maxOf(visibleScreens - 1, 0)
        if (visibleScreens == 0) handler.removeCallbacks(check)
    }

    private fun plan() {
        handler.removeCallbacks(check)
        val app = context ?: return
        val interval = intervalMs(app)
        if (interval == 0L) return
        handler.postDelayed(check, waitMs(app, interval))
    }

    private fun waitMs(context: Context, interval: Long): Long = delayMs(
        System.currentTimeMillis(), PullClient.lastClaimMs(context), interval, PullClient.nextClaimInMs(context),
        sinceCheckMs = lastCheckAt?.let { SystemClock.elapsedRealtime() - it }
    )

    private fun claim() {
        val app = context ?: return
        val interval = intervalMs(app)
        if (interval == 0L) return
        // Another claim ran since this one was planned, for example after a network change
        val wait = waitMs(app, interval)
        if (wait > 0L) {
            handler.postDelayed(check, wait)
            return
        }
        lastCheckAt = SystemClock.elapsedRealtime()
        PullClient.claimNow(app, PullClient.POLL)
        // Not from the last claim: a failed one must not lead to the next one at once
        handler.postDelayed(check, interval)
    }

    // 0 means no checks. A refused key can only get a 401, and with the sticky notification on the
    // alarm already checks at this interval.
    private fun intervalMs(context: Context): Long {
        val seconds = DeviceConfig.claimIntervalSeconds(context)
        if (seconds == 0 || ApiKeyStatus.rejectedAt(context) > 0L || stickyChecks(context)) return 0L
        return seconds * 1000L + MARGIN_MS
    }

    private fun stickyChecks(context: Context): Boolean =
        KeepAlive.AVAILABLE && SharedPreferenceHelper.getSharedPreferenceBoolean(
            context, AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY, false
        )

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityResumed(activity: Activity) {}
    override fun onActivityPaused(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
}
