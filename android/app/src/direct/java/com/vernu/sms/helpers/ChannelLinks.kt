package com.vernu.sms.helpers

// Website links this build opens. Null hides the link.
object ChannelLinks {
    val home: String? = "https://textbee.dev"
    val register: String? = "https://app.textbee.dev/register"
    val dashboard: String? = "https://app.textbee.dev/dashboard"
    val account: String? = "https://app.textbee.dev/dashboard/account"
    val pricing: String? = "https://textbee.dev/pricing?ref=android-dashboard"
    val quotaUpgrade: String? = "https://textbee.dev/pricing?ref=android-quota"
    val docs: String? = "https://textbee.dev/docs"
    val community: String? = "https://textbee.dev/discord"
    val communityTitle: String? = "Join our Discord"
    val smsPermissionGuide: String? =
        "https://textbee.dev/blog/android-15-send-sms-permission-guide?utm_source=android&utm_medium=app&utm_campaign=sms_permission"
    const val SUPPORT = "https://app.textbee.dev/dashboard/account/get-support"

    // Fixed texts for limit errors. Null shows the server message.
    val sendLimitText: String? = null
    val deviceLimitText: String? = null

    // Intro of the restricted settings steps. Null keeps the shared text.
    val restrictedSettingsIntro: String? = null
}
