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

    // Its name on the phone. The new app is called almost the same, so the texts say "the old app". The name
    // only helps to find it: this app shows a Device ID too, and comparing that one would always match.
    private const val NAME = "textbee.dev"

    const val MOVE_TITLE = "Moving from the old textbee app?"
    val MOVE_STEPS = listOf(
        "Tap Get Started and sign in with textbee",
        "Pick the same device",
        // Only the last screen knows if the old app can go
        "Keep the old app until setup says to remove it",
    )
    const val MOVE_KEEPS = "Your device ID and API keys stay the same."
    const val KEEP = "Keep the old textbee app for now: it may still send and receive SMS as another device. " +
        "To use that device here instead, tap Disconnect Device in the settings of this app, then sign in again and pick it."
    const val REMOVE = "Remove the old app"
    const val NO_APP_INFO = "In the phone settings, open Apps and remove the old app, named $NAME."

    enum class Step { NONE, KEEP, REMOVE }

    /** From saved state, where the name is kept as text. */
    fun stepNamed(name: String?): Step = Step.values().firstOrNull { it.name == name } ?: Step.NONE

    /** Only a build under another package looks for the old app. */
    fun looksFor(ownPackage: String): Boolean = ownPackage != PACKAGE && ownPackage != DEV_PACKAGE

    /**
     * What a finished sign-in says about the old app. This app cannot see which device the old app uses:
     * a device added here, now or before, leaves the old app at work, and a sign-in to a device this app
     * already had says nothing about it. Only another device picked from the account can be the old app's.
     */
    fun stepAfterSignIn(reconnected: Boolean, addedHere: Boolean, hadBefore: Boolean, deviceId: String?): Step = when {
        deviceId.isNullOrEmpty() -> Step.NONE
        !reconnected || addedHere -> Step.KEEP
        hadBefore -> Step.NONE
        else -> Step.REMOVE
    }

    /** What of [step] a screen shows. The old app stays until this phone can do its work. */
    fun shownStep(step: Step, found: Boolean, canReplace: Boolean, deviceId: String?): Step = when {
        !found -> Step.NONE
        step == Step.REMOVE && (!canReplace || deviceId.isNullOrEmpty()) -> Step.NONE
        else -> step
    }

    /** Two devices on one phone have the same name by default, so the user compares the ID. */
    fun removeHint(deviceId: String): String =
        "Open the old textbee app, named $NAME on your phone, and check its Device ID. If it is also $deviceId, " +
            "you can remove the old app. " +
            "First wait until it has sent its last messages, and turn on Receive SMS here if you need it."

    /** This app was connected to the device already, now or before a disconnect. */
    fun hadBefore(context: Context, currentDeviceId: String?, deviceId: String?): Boolean =
        deviceId == currentDeviceId || deviceId in ids(context, AppConstants.SHARED_PREFS_EARLIER_DEVICE_IDS_KEY)

    fun saveEarlier(context: Context, deviceId: String?) =
        save(context, AppConstants.SHARED_PREFS_EARLIER_DEVICE_IDS_KEY, deviceId)

    fun wasAdded(context: Context, deviceId: String?): Boolean =
        deviceId in ids(context, AppConstants.SHARED_PREFS_ADDED_DEVICE_IDS_KEY)

    fun saveAdded(context: Context, deviceId: String?) =
        save(context, AppConstants.SHARED_PREFS_ADDED_DEVICE_IDS_KEY, deviceId)

    private fun save(context: Context, key: String, deviceId: String?) {
        if (deviceId.isNullOrEmpty()) return
        SharedPreferenceHelper.preferences(context).edit().putStringSet(key, ids(context, key) + deviceId).apply()
    }

    private fun ids(context: Context, key: String): Set<String> =
        SharedPreferenceHelper.preferences(context).getStringSet(key, null).orEmpty()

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
