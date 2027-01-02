package com.vernu.sms.helpers

import android.content.Context
import com.vernu.sms.AppConstants
import com.vernu.sms.services.KeepAlive

// How messages to send reach this phone, as the server decided
enum class Delivery {
    PUSH, POLL,
    // The server does not send to this phone
    NONE,
    // No push token, and the server does not know the delivery mode
    OLD_SERVER,
    // No push token, and no answer from the server yet
    UNKNOWN;

    companion object {
        // mode is null before the first reply on this connection and empty when the server sent none.
        // fastClaims: the server lets this phone claim at an interval, which decides for a mode of a later server.
        fun of(mode: String?, noPush: Boolean, fastClaims: Boolean): Delivery = when {
            mode == "push" -> PUSH
            mode == "poll" -> POLL
            mode == "none" -> NONE
            !mode.isNullOrEmpty() && fastClaims -> POLL
            !noPush -> PUSH
            mode == "" -> OLD_SERVER
            else -> UNKNOWN
        }
    }
}

// What the app does with its sticky notification when a config arrives
enum class StickyChange { NONE, TURN_ON, TURN_OFF }

object PushState {
    fun delivery(context: Context): Delivery = Delivery.of(
        DeviceConfig.deliveryMode(context), noPush(context),
        DeviceConfig.pullEnabled(context) && DeviceConfig.pollIntervalSeconds(context) > 0
    )

    /** No push, and no reply yet that says how messages reach this phone. */
    fun waitsForFirstReply(context: Context): Boolean = noPush(context) && DeviceConfig.deliveryMode(context) == null

    /** The server still sends by push, which cannot arrive any more. */
    fun lostPush(context: Context): Boolean =
        delivery(context) == Delivery.PUSH && blocked(PushToken.playServicesStatus(context))

    /** No push can arrive: this build has none, or Play services is missing or turned off. */
    fun blocked(playServicesStatus: Int?): Boolean = !PushToken.AVAILABLE || PushFacts.blocksPush(playServicesStatus)

    // A build without push can replace one that had a token, so the stored flag is not enough
    /** The last setup had no push token, and none was reported since. Always true in a build without push. */
    fun noPush(context: Context): Boolean = !PushToken.AVAILABLE ||
        SharedPreferenceHelper.getSharedPreferenceBoolean(context, AppConstants.SHARED_PREFS_NO_PUSH_KEY, false)

    /** After a setup screen stored the connection, and before its first heartbeat. */
    fun connected(context: Context, facts: PushFacts) {
        // The mode of an earlier connection says nothing about this one
        SharedPreferenceHelper.clearSharedPreference(context, AppConstants.SHARED_PREFS_CONFIG_DELIVERY_MODE_KEY)
        SharedPreferenceHelper.clearSharedPreference(context, AppConstants.SHARED_PREFS_LATE_BANNER_CLOSED_KEY)
        if (facts.token != null) clear(context) else save(context)
    }

    // A heartbeat waits only a few seconds, so a slow answer changes nothing here
    fun heartbeatAnswered(context: Context, facts: PushFacts) {
        if (facts.token != null) clear(context)
        else if (noPush(context) || blocked(facts.playServicesStatus)) save(context)
    }

    /** The server has a push token of this phone. */
    fun clear(context: Context) {
        SharedPreferenceHelper.preferences(context).edit()
            .remove(AppConstants.SHARED_PREFS_NO_PUSH_KEY)
            .apply()
    }

    fun lateBannerClosed(context: Context): Boolean =
        SharedPreferenceHelper.getSharedPreferenceBoolean(context, AppConstants.SHARED_PREFS_LATE_BANNER_CLOSED_KEY, false)

    fun closeLateBanner(context: Context) =
        SharedPreferenceHelper.setSharedPreferenceBoolean(context, AppConstants.SHARED_PREFS_LATE_BANNER_CLOSED_KEY, true)

    private fun save(context: Context) {
        SharedPreferenceHelper.preferences(context).edit()
            .putBoolean(AppConstants.SHARED_PREFS_NO_PUSH_KEY, true)
            .apply()
    }

    // The user's own choice always stays: the switch is only turned on while it was never touched,
    // and only turned off again when the app turned it on
    fun stickyChange(delivery: Delivery, hasInterval: Boolean, switchTouched: Boolean, turnedOnByApp: Boolean): StickyChange {
        val needed = delivery == Delivery.POLL && hasInterval
        return when {
            needed && !switchTouched -> StickyChange.TURN_ON
            !needed && turnedOnByApp -> StickyChange.TURN_OFF
            else -> StickyChange.NONE
        }
    }

    /** Called with each stored server config. Fast checks run in the sticky service. */
    fun configRead(context: Context, config: ParsedConfig) {
        if (config.deliveryMode == "push") {
            SharedPreferenceHelper.clearSharedPreference(context, AppConstants.SHARED_PREFS_LATE_BANNER_CLOSED_KEY)
        }
        OpenAppChecks.changed()
        if (!KeepAlive.AVAILABLE) return
        val prefs = SharedPreferenceHelper.preferences(context)
        val change = stickyChange(
            Delivery.of(config.deliveryMode.orEmpty(), noPush(context), config.pullEnabled && config.pollIntervalSeconds != null),
            config.pollIntervalSeconds != null,
            switchTouched = prefs.contains(AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY),
            turnedOnByApp = prefs.getBoolean(AppConstants.SHARED_PREFS_STICKY_BY_APP_KEY, false),
        )
        when (change) {
            StickyChange.NONE -> Unit
            StickyChange.TURN_ON -> prefs.edit()
                .putBoolean(AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY, true)
                .putBoolean(AppConstants.SHARED_PREFS_STICKY_BY_APP_KEY, true)
                .apply()
            StickyChange.TURN_OFF -> {
                // Removed, not false: the user still has not touched the switch
                prefs.edit()
                    .remove(AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY)
                    .remove(AppConstants.SHARED_PREFS_STICKY_BY_APP_KEY)
                    .apply()
                KeepAlive.stop(context)
            }
        }
        if (HeartbeatHelper.isDeviceEligibleForHeartbeat(context)) KeepAlive.restartForPolling(context)
        if (change != StickyChange.NONE) {
            // With the new switch: two replies close together can move it after the first call
            OpenAppChecks.changed()
            // Reports the moved switch. Its reply changes nothing more, so this ends after one.
            HeartbeatManager.triggerHeartbeat(context)
        }
    }

    /** The user may come back from the battery settings, so fast checks start now. Does nothing with push. */
    fun appResumed(context: Context) {
        if (DeviceConfig.pollIntervalSeconds(context) == 0) return
        if (HeartbeatHelper.isDeviceEligibleForHeartbeat(context)) KeepAlive.restartForPolling(context)
    }

    /** The user moved the sticky notification switch, so the app never moves it again. */
    fun stickyTouched(context: Context) {
        SharedPreferenceHelper.clearSharedPreference(context, AppConstants.SHARED_PREFS_STICKY_BY_APP_KEY)
        // Runs after the caller stored the new switch
        OpenAppChecks.changed()
    }
}
