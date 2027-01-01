package com.vernu.sms.helpers

import com.vernu.sms.helpers.SMSFilterHelper.FilterConfig
import com.vernu.sms.helpers.SMSFilterHelper.FilterMode

/**
 * What happens to an incoming SMS with the current settings, for the line under
 * the filter switch and the filter row in Settings. It only describes:
 * [SMSFilterHelper.decide] does the filtering.
 */
data class SMSFilterResult(
    val outcome: Outcome,
    // Zero-based SIM slots to name in the text. Empty means every SIM.
    val simSlots: List<Int> = emptyList(),
    val ruleCount: Int = 0
) {
    enum class Outcome {
        RECEIVE_OFF, NO_SMS_PERMISSION, FILTER_OFF, NO_SELECTED_SIM,
        FORWARDS_ALL, FORWARDS_ALL_EXCEPT_MATCHES, FORWARDS_ONLY_MATCHES
    }

    /** True when the saved rules decide which SMS are forwarded. */
    val rulesInUse: Boolean
        get() = outcome == Outcome.FORWARDS_ALL_EXCEPT_MATCHES || outcome == Outcome.FORWARDS_ONLY_MATCHES

    companion object {
        /**
         * [presentSlots] holds the SIM slots in the device now. Null means they
         * are not known: not read yet, or no phone access.
         */
        @JvmStatic
        fun of(
            config: FilterConfig,
            receiveSmsEnabled: Boolean,
            smsPermissionGranted: Boolean,
            presentSlots: List<Int>?
        ): SMSFilterResult {
            if (!receiveSmsEnabled) return SMSFilterResult(Outcome.RECEIVE_OFF)
            if (!smsPermissionGranted) return SMSFilterResult(Outcome.NO_SMS_PERMISSION)
            if (!config.enabled) return SMSFilterResult(Outcome.FILTER_OFF)

            val saved = config.allowedSimSlots.orEmpty().distinct().sorted()
            val named = if (presentSlots == null) saved else saved.filter { it in presentSlots }
            if (saved.isNotEmpty() && named.isEmpty()) return SMSFilterResult(Outcome.NO_SELECTED_SIM)

            val outcome = when {
                config.rules.isEmpty() -> Outcome.FORWARDS_ALL
                config.mode == FilterMode.ALLOW_LIST -> Outcome.FORWARDS_ONLY_MATCHES
                else -> Outcome.FORWARDS_ALL_EXCEPT_MATCHES
            }
            return SMSFilterResult(outcome, named, config.rules.size)
        }
    }
}
