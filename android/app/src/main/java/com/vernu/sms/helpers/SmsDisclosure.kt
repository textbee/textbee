package com.vernu.sms.helpers

import android.Manifest
import android.content.Context
import com.vernu.sms.AppConstants

// The text shown before Android asks for an SMS permission
object SmsDisclosure {
    const val TITLE = "How textbee uses SMS"
    const val BODY = "textbee sends the text messages that you or your apps queue in your textbee account, " +
        "from this phone's SIM. Your carrier may charge for them. If you turn on receiving, textbee uploads " +
        "incoming text messages (sender number, message text and time) to your textbee account and to any " +
        "webhooks you set up, even when the app is closed. textbee also uploads the phone's SIM details " +
        "(carrier and SIM name) so you can choose a SIM. textbee does not read your existing message history."
    const val AGREE = "Agree and continue"
    const val NOT_NOW = "Not now"

    private val SMS_PERMISSIONS = setOf(Manifest.permission.SEND_SMS, Manifest.permission.RECEIVE_SMS)

    fun isAccepted(context: Context): Boolean = SharedPreferenceHelper.getSharedPreferenceBoolean(
        context, AppConstants.SHARED_PREFS_SMS_DISCLOSURE_ACCEPTED_KEY, false
    )

    fun accept(context: Context) {
        SharedPreferenceHelper.setSharedPreferenceBoolean(
            context, AppConstants.SHARED_PREFS_SMS_DISCLOSURE_ACCEPTED_KEY, true
        )
    }

    // True when a request for these permissions must show the disclosure first
    fun needed(accepted: Boolean, permissions: Collection<String>): Boolean =
        !accepted && permissions.any { it in SMS_PERMISSIONS }

    fun needed(context: Context, permissions: Collection<String>): Boolean =
        needed(isAccepted(context), permissions)
}
