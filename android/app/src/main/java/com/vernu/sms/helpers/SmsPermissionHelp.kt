package com.vernu.sms.helpers

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import android.widget.Toast
import androidx.core.app.ActivityCompat
import com.vernu.sms.AppConstants

// Shared help for a missing SMS permission, including Android 15 restricted settings
object SmsPermissionHelp {
    private const val MENU_STEP =
        "Tap the menu (⋮) in the top right and choose Allow restricted settings. Confirm with your PIN or fingerprint. If the menu is not there, skip this step."

    val needsRestrictedSettings: Boolean get() = Build.VERSION.SDK_INT >= 35

    fun steps(restricted: Boolean = needsRestrictedSettings): List<String> = listOfNotNull(
        "Tap Open app settings below.",
        MENU_STEP.takeIf { restricted },
        "Tap Permissions, then SMS, then Allow.",
        "Come back to textbee.",
    )

    fun intro(restricted: Boolean = needsRestrictedSettings): String =
        ChannelLinks.restrictedSettingsIntro?.takeIf { restricted } ?: sharedIntro(restricted)

    private fun sharedIntro(restricted: Boolean): String =
        if (restricted) "Android can lock SMS for apps installed outside the Play Store until you allow restricted settings."
        else "Android does not ask again after a denial. Allow SMS in the app settings."

    fun findActivity(context: Context): Activity? {
        var current: Context? = context
        while (current is ContextWrapper) {
            if (current is Activity) return current
            current = current.baseContext
        }
        return null
    }

    fun isBlocked(granted: Boolean, requestedBefore: Boolean, canShowRationale: Boolean): Boolean =
        !granted && requestedBefore && !canShowRationale

    fun canShowRationale(activity: Activity?, permission: String): Boolean =
        activity != null && ActivityCompat.shouldShowRequestPermissionRationale(activity, permission)

    fun openAppSettings(context: Context) {
        val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        if (!start(context, details)) start(context, Intent(Settings.ACTION_SETTINGS))
    }

    /** Opens the battery setting and says what to tap there. */
    fun openBatterySettings(context: Context) {
        val manufacturer = Build.MANUFACTURER ?: ""
        val opened = BatterySettings.screensToTry(manufacturer, Build.VERSION.SDK_INT).firstOrNull { screen ->
            val target = BatterySettings.target(screen, context.packageName)
            start(context, Intent(target.action, target.uri?.let { Uri.parse(it) }))
        }
        if (opened == null) start(context, Intent(Settings.ACTION_SETTINGS))
        else Toast.makeText(
            context.applicationContext, BatterySettings.hint(opened, manufacturer, Build.VERSION.SDK_INT), Toast.LENGTH_LONG
        ).show()
    }

    /** The battery screen of the phone maker, where the steps of [DeviceHealthRows.oemTips] start. */
    fun openBrandBattery(context: Context) {
        val samsung = Intent("com.samsung.android.sm.ACTION_BATTERY").setPackage("com.samsung.android.lool")
        if (Build.MANUFACTURER.equals("samsung", ignoreCase = true) && start(context, samsung)) return
        if (start(context, Intent(Intent.ACTION_POWER_USAGE_SUMMARY))) return
        if (start(context, Intent(Settings.ACTION_SETTINGS))) {
            Toast.makeText(context, "Open Battery in the settings", Toast.LENGTH_LONG).show()
        }
    }

    fun openGuide(context: Context) {
        val url = ChannelLinks.smsPermissionGuide ?: return
        start(context, Intent(Intent.ACTION_VIEW, Uri.parse(url)))
    }

    // Tells the server right away, so the dashboard warning clears without waiting for the next heartbeat
    fun reportGranted(context: Context) {
        val app = context.applicationContext
        Thread {
            try {
                val deviceId = SharedPreferenceHelper.getSharedPreferenceString(app, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, "") ?: ""
                val apiKey = SharedPreferenceHelper.getSharedPreferenceString(app, AppConstants.SHARED_PREFS_API_KEY_KEY, "") ?: ""
                if (apiKey.isNotEmpty() && HeartbeatHelper.isDeviceEligibleForHeartbeat(app)) {
                    HeartbeatHelper.sendHeartbeat(app, deviceId, apiKey)
                    HeartbeatManager.scheduleIfNetworkChanged(app)
                }
            } catch (e: Throwable) {
                Log.e("SmsPermissionHelp", "Heartbeat after permission grant failed", e)
            }
        }.start()
    }

    private fun start(context: Context, intent: Intent): Boolean = try {
        if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        true
    } catch (e: Exception) {
        false
    }
}
