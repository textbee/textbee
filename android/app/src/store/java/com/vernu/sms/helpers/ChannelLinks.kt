package com.vernu.sms.helpers

// Website links this build opens. Null hides the link.
object ChannelLinks {
    val home: String? = null
    val register: String? = null
    val dashboard: String? = null
    val account: String? = null
    val pricing: String? = null
    val quotaUpgrade: String? = null
    val docs: String? = null
    val community: String? = null
    val communityTitle: String? = null
    val smsPermissionGuide: String? = null
    const val SUPPORT = "mailto:support@textbee.dev"

    // Fixed texts for limit errors. Null shows the server message.
    val sendLimitText: String? = "Message limit reached."
    val deviceLimitText: String? = "Device limit reached. Disable or delete another device to connect this one."

    // Intro of the restricted settings steps. Null keeps the shared text.
    val restrictedSettingsIntro: String? = "Android may lock SMS for this app until you allow restricted settings."
}
