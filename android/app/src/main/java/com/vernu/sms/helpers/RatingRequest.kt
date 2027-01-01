package com.vernu.sms.helpers

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.vernu.sms.ApiManagerKt
import com.vernu.sms.AppConstants
import com.vernu.sms.TextbeeUtils
import kotlinx.coroutines.CancellationException

// Ratings on Google Play: the card on the home screen and the row in Settings. Both are for the textbee
// app that Google Play installed. An app someone built from this code has another package name, so it never
// sends its users to our page.
object RatingRequest {
    const val APP_PACKAGE = "app.textbee"
    private const val PLAY_PACKAGE = "com.android.vending"
    private const val CHECK_GAP_MS = 60 * 60 * 1000L

    /** So the card does not open together with the screen. */
    const val OPEN_DELAY_MS = 1_500L

    fun canRate(storeBuild: Boolean, ownPackage: String, installer: String?): Boolean =
        storeBuild && ownPackage == APP_PACKAGE && installer == PLAY_PACKAGE

    fun canRate(context: Context): Boolean = canRate(
        StoreReview.AVAILABLE, context.packageName, InstallSource.get(context)?.installerPackage
    )

    /** A last check in the future can only come from a clock change. */
    fun isDue(nowMs: Long, lastCheckMs: Long): Boolean = nowMs - lastCheckMs !in 0 until CHECK_GAP_MS

    /**
     * Asks the server if this is a good moment, and then opens the card. The server knows the messages and
     * the last request. [inFront]: the home screen still shows with nothing over it, read again before each step.
     */
    suspend fun askOnOpen(activity: Activity, inFront: () -> Boolean) {
        val context = activity.applicationContext
        if (!DeviceConfig.ratingRequestEnabled(context) || !canRate(context) || !inFront()) return
        // The home screen shows a red warning then
        if (!DeviceHealth.evaluate(context).hasSendSmsPermission) return
        val deviceId = stored(context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY)
        val apiKey = stored(context, AppConstants.SHARED_PREFS_API_KEY_KEY)
        if (deviceId.isEmpty() || apiKey.isEmpty()) return
        val now = System.currentTimeMillis()
        if (!isDue(now, lastCheckMs(context))) return
        SharedPreferenceHelper.setSharedPreferenceString(
            context, AppConstants.SHARED_PREFS_LAST_RATING_CHECK_MS_KEY, now.toString()
        )
        try {
            // First, so the server does not count a request that Google Play cannot show
            val open = StoreReview.prepare(context)
            if (open == null) {
                DeviceLog.log(context, "rating_request", "not available")
                return
            }
            if (!inFront()) return
            val response = ApiManagerKt.getApiService().requestRating(deviceId, apiKey)
            val ask = response.isSuccessful && response.body()?.data?.ask == true
            val opens = ask && inFront()
            DeviceLog.log(context, "rating_request", if (opens) "asked" else if (ask) "left the screen" else "not now")
            if (opens) open(activity)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            TextbeeUtils.logException(e, "Rating request failed")
        }
    }

    /** The page of this app in Google Play, or in the browser when the store app is turned off. */
    fun openPage(context: Context) {
        val page = "details?id=$APP_PACKAGE"
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("market://$page")).setPackage(PLAY_PACKAGE)
        if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            Links.open(context, "https://play.google.com/store/apps/$page")
        }
    }

    private fun stored(context: Context, key: String): String =
        SharedPreferenceHelper.getSharedPreferenceString(context, key, "").orEmpty()

    private fun lastCheckMs(context: Context): Long =
        stored(context, AppConstants.SHARED_PREFS_LAST_RATING_CHECK_MS_KEY).toLongOrNull() ?: 0L
}
