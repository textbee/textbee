package com.vernu.sms.helpers

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.Executors

/** Catches changes made in system settings or permission dialogs when the user returns to the app. */
class SettingsChangeWatcher : Application.ActivityLifecycleCallbacks {
    private val executor = Executors.newSingleThreadExecutor()
    // Immediate, so the first read is never later than the one of the screen
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var batteryRecheck: Job? = null

    override fun onActivityResumed(activity: Activity) {
        val appContext = activity.applicationContext
        checkSettings(appContext)
        batteryRecheck?.cancel()
        batteryRecheck = scope.launch {
            BatteryRecheck.run(
                read = { BatteryRecheck.ignoringOptimizations(appContext) },
                onLate = {
                    BatteryRecheck.announce()
                    checkSettings(appContext)
                }
            )
        }
    }

    override fun onActivityPaused(activity: Activity) {
        batteryRecheck?.cancel()
    }

    private fun checkSettings(appContext: Context) {
        executor.execute {
            try {
                HeartbeatManager.triggerHeartbeatIfSettingsChanged(appContext)
            } catch (e: Exception) {
                android.util.Log.w("SettingsChangeWatcher", "Settings check failed: ${e.message}")
            }
        }
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
}
