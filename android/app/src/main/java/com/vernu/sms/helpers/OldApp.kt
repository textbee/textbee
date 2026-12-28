package com.vernu.sms.helpers

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import com.vernu.sms.AppConstants
import com.vernu.sms.TextbeeUtils

// The first textbee app. A build under another package finds it, so the user can move the device here and remove it.
object OldApp {
    const val PACKAGE = "com.vernu.sms"
    private const val DEV_PACKAGE = "com.vernu.sms.dev"

    // Its name on the phone. Every text calls it this.
    const val NAME = "textbee.dev"

    const val FOUND = "The old app, $NAME, is on this phone. To move your device here, tap Get Started, then " +
        "Sign in with textbee, and pick the same device. Your device ID and API keys stay the same."
    const val KEEP = "You added this device as a new one. Keep $NAME for now: it may still send and receive " +
        "SMS as another device. To use that device here instead, open Settings in this app, tap Disconnect " +
        "Device, then sign in again and pick that device, not this one."
    const val REMOVE = "Remove $NAME"
    const val NO_APP_INFO = "Open the phone settings, then Apps, and remove $NAME."

    enum class Step { NONE, KEEP, REMOVE }

    /** Only a build under another package looks for the old app. */
    fun looksFor(ownPackage: String): Boolean = ownPackage != PACKAGE && ownPackage != DEV_PACKAGE

    /**
     * What a finished sign-in says about the old app. This app cannot see which device the old app uses:
     * a device added here, now or before, leaves the old app at work, and a sign-in to the device this app
     * already had says nothing about it. Only another device picked from the account can be the old app's.
     */
    fun stepAfterSignIn(
        reconnected: Boolean, addedHere: Boolean, previousDeviceId: String?, deviceId: String?
    ): Step = when {
        deviceId.isNullOrEmpty() -> Step.NONE
        !reconnected || addedHere -> Step.KEEP
        previousDeviceId == deviceId -> Step.NONE
        else -> Step.REMOVE
    }

    /** What of [step] a screen shows. The old app stays until this phone can send. */
    fun shownStep(step: Step, found: Boolean, canSend: Boolean): Step = when {
        !found -> Step.NONE
        step == Step.REMOVE && !canSend -> Step.NONE
        else -> step
    }

    /** Names the device, so a user who picked the wrong one sees it before removing anything. */
    fun removeHint(deviceName: String?): String {
        val device = deviceName?.takeIf { it.isNotBlank() }?.let { "\"$it\"" } ?: "this"
        return "If $device is the device you used in $NAME, you can remove that app. First turn on " +
            "Receive SMS here if you need it, and wait until $NAME has sent its last messages. " +
            "Then tap Uninstall on the next screen."
    }

    fun wasAdded(context: Context, deviceId: String?): Boolean = deviceId in addedDevices(context)

    fun saveAdded(context: Context, deviceId: String) {
        SharedPreferenceHelper.preferences(context).edit()
            .putStringSet(AppConstants.SHARED_PREFS_ADDED_DEVICE_IDS_KEY, addedDevices(context) + deviceId)
            .apply()
    }

    private fun addedDevices(context: Context): Set<String> =
        SharedPreferenceHelper.preferences(context)
            .getStringSet(AppConstants.SHARED_PREFS_ADDED_DEVICE_IDS_KEY, null).orEmpty()

    fun isInstalled(context: Context): Boolean {
        if (!looksFor(context.packageName)) return false
        return try {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(PACKAGE, 0)
            true
        } catch (e: PackageManager.NameNotFoundException) {
            false
        }
    }

    /** The system app info page of the old app. The user removes it there, so no delete permission is needed. */
    fun openAppInfo(context: Context) {
        val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", PACKAGE, null))
        if (context !is Activity) details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(details)
        } catch (e: Exception) {
            TextbeeUtils.logException(e, "Old app info page did not open")
            Toast.makeText(context, NO_APP_INFO, Toast.LENGTH_LONG).show()
        }
    }
}
