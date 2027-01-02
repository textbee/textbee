package com.vernu.sms.ui.settings

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.vernu.sms.R
import com.vernu.sms.helpers.SMSFilterResult
import com.vernu.sms.helpers.SMSFilterResult.Outcome

@Composable
fun smsFilterResultText(result: SMSFilterResult): String = when (result.outcome) {
    Outcome.RECEIVE_OFF -> stringResource(R.string.sms_filters_result_receive_off)
    Outcome.NO_SMS_PERMISSION -> stringResource(R.string.sms_filters_result_no_permission)
    Outcome.FILTER_OFF -> stringResource(R.string.sms_filters_result_off)
    Outcome.NO_SELECTED_SIM -> stringResource(R.string.sms_filters_result_no_selected_sim)
    Outcome.FORWARDS_ALL ->
        if (result.simSlots.isEmpty()) stringResource(R.string.sms_filters_result_all)
        else stringResource(R.string.sms_filters_result_all_sims, simNames(result.simSlots))
    Outcome.FORWARDS_ALL_EXCEPT_MATCHES -> rulesText(
        result,
        one = R.string.sms_filters_result_except_one,
        many = R.string.sms_filters_result_except_many,
        oneWithSims = R.string.sms_filters_result_except_sims_one,
        manyWithSims = R.string.sms_filters_result_except_sims_many
    )
    Outcome.FORWARDS_ONLY_MATCHES -> rulesText(
        result,
        one = R.string.sms_filters_result_only_one,
        many = R.string.sms_filters_result_only_many,
        oneWithSims = R.string.sms_filters_result_only_sims_one,
        manyWithSims = R.string.sms_filters_result_only_sims_many
    )
}

// Plain strings, not plurals: Android picks a plural form by the device language,
// and the texts exist only in English.
@Composable
private fun rulesText(
    result: SMSFilterResult,
    @StringRes one: Int,
    @StringRes many: Int,
    @StringRes oneWithSims: Int,
    @StringRes manyWithSims: Int
): String {
    val sims = simNames(result.simSlots)
    return when {
        result.ruleCount == 1 && sims.isEmpty() -> stringResource(one)
        result.ruleCount == 1 -> stringResource(oneWithSims, sims)
        sims.isEmpty() -> stringResource(many, result.ruleCount)
        else -> stringResource(manyWithSims, result.ruleCount, sims)
    }
}

/** "SIM 1, SIM 2" for zero-based [slots]. */
@Composable
internal fun simNames(slots: List<Int>): String =
    slots.map { stringResource(R.string.sms_filters_sim, it + 1) }.joinToString(", ")
