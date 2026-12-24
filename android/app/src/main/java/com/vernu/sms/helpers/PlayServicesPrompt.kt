package com.vernu.sms.helpers

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.util.Log

// Google's libraries post "This app won't work unless you enable Google Play services" in this app's
// name. That is not true here: without push the app asks the server for messages. Setup says so itself.
object PlayServicesPrompt {
    private const val TAG = "PlayServicesPrompt"
    // The channel Google's libraries use for nothing else; they keep the importance of an existing one
    private const val CHANNEL_ID = "com.google.android.gms.availability"
    private const val CHANNEL_NAME = "Google Play services availability"
    // The ids those libraries use for the warning
    private val NOTIFICATION_IDS = intArrayOf(10436, 39789)

    /** Turns the warning off. Must run before the libraries start, so before any content provider. */
    fun mute(context: Context) {
        // Android 7 has no channels, so the warning can still show there
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            if (manager.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE) return
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_NONE)
            )
            // One that an older version of this app left on the screen
            NOTIFICATION_IDS.forEach(manager::cancel)
        } catch (e: Exception) {
            Log.w(TAG, "Play services warning not muted: ${e.message}")
        }
    }
}
