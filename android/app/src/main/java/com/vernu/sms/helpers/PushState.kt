package com.vernu.sms.helpers

import android.content.Context
import com.google.gson.JsonElement
import com.vernu.sms.AppConstants
import com.vernu.sms.services.KeepAlive

// The server's pullEnabled in the reply to a heartbeat of a phone without push
enum class PullAnswer { ON, OFF, MISSING }

// What the app knows about its own push delivery, for its texts. The server decides the delivery itself.
object PushState {
    fun noPush(context: Context): Boolean =
        SharedPreferenceHelper.getSharedPreferenceBoolean(context, AppConstants.SHARED_PREFS_NO_PUSH_KEY, false)

    fun playServicesStatus(context: Context): Int? =
        SharedPreferenceHelper.getSharedPreferenceInt(context, AppConstants.SHARED_PREFS_PLAY_SERVICES_STATUS_KEY, -1)
            .takeIf { it >= 0 }

    // Null until a heartbeat without a token was answered on this connection
    fun pullAnswer(context: Context): PullAnswer? {
        val stored = SharedPreferenceHelper.getSharedPreferenceString(context, AppConstants.SHARED_PREFS_PULL_ANSWER_KEY, null)
        return PullAnswer.values().find { it.name == stored }
    }

    fun answerOf(config: JsonElement?): PullAnswer {
        val obj = config?.takeIf { it.isJsonObject }?.asJsonObject ?: return PullAnswer.MISSING
        return when (DeviceConfig.boolOf(obj, "pullEnabled")) {
            true -> PullAnswer.ON
            false -> PullAnswer.OFF
            null -> PullAnswer.MISSING
        }
    }

    /** After a setup screen stored the connection and the gateway switch, and before its first heartbeat. */
    fun connected(context: Context, facts: PushFacts) {
        clear(context)
        if (facts.token != null) return
        save(context, facts, null)
        if (KeepAlive.AVAILABLE) turnOnSticky(context)
    }

    fun heartbeatAnswered(context: Context, facts: PushFacts, config: JsonElement?) {
        when {
            facts.token != null -> clear(context)
            PushFacts.noPushAfterHeartbeat(noPush(context), facts) -> save(context, facts, answerOf(config))
        }
    }

    /** The server has a working token again. */
    fun clear(context: Context) {
        SharedPreferenceHelper.preferences(context).edit()
            .remove(AppConstants.SHARED_PREFS_NO_PUSH_KEY)
            .remove(AppConstants.SHARED_PREFS_PLAY_SERVICES_STATUS_KEY)
            .remove(AppConstants.SHARED_PREFS_PULL_ANSWER_KEY)
            .apply()
    }

    private fun save(context: Context, facts: PushFacts, answer: PullAnswer?) {
        SharedPreferenceHelper.preferences(context).edit()
            .putBoolean(AppConstants.SHARED_PREFS_NO_PUSH_KEY, true)
            .putInt(AppConstants.SHARED_PREFS_PLAY_SERVICES_STATUS_KEY, facts.playServicesStatus ?: -1)
            .putString(AppConstants.SHARED_PREFS_PULL_ANSWER_KEY, answer?.name)
            .apply()
    }

    // Fast claims run in the sticky service. Turned on once only, so a user who turns it off keeps it off.
    private fun turnOnSticky(context: Context) {
        if (!SharedPreferenceHelper.getSharedPreferenceBoolean(context, AppConstants.SHARED_PREFS_STICKY_TURNED_ON_KEY, false)) {
            SharedPreferenceHelper.preferences(context).edit()
                .putBoolean(AppConstants.SHARED_PREFS_STICKY_TURNED_ON_KEY, true)
                .putBoolean(AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY, true)
                .apply()
        }
        if (SharedPreferenceHelper.getSharedPreferenceBoolean(context, AppConstants.SHARED_PREFS_GATEWAY_ENABLED_KEY, false)) {
            KeepAlive.start(context)
        }
    }
}
