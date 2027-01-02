package com.vernu.sms.helpers

import com.vernu.sms.helpers.SMSFilterHelper.Decision
import com.vernu.sms.helpers.SMSFilterHelper.FilterConfig
import com.vernu.sms.helpers.SMSFilterHelper.FilterMode
import com.vernu.sms.helpers.SMSFilterResult.Outcome
import com.vernu.sms.models.SMSFilterRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SMSFilterResultTest {
    private val rule = SMSFilterRule("BANK", SMSFilterRule.MatchType.CONTAINS)

    private fun config(
        enabled: Boolean = true,
        mode: FilterMode = FilterMode.BLOCK_LIST,
        slots: List<Int>? = emptyList(),
        rules: List<SMSFilterRule> = emptyList()
    ) = FilterConfig().apply {
        this.enabled = enabled
        this.mode = mode
        this.allowedSimSlots = slots?.toMutableList()
        this.rules = rules.toMutableList()
    }

    private fun result(
        config: FilterConfig,
        receive: Boolean = true,
        permission: Boolean = true,
        present: List<Int>? = listOf(0, 1)
    ) = SMSFilterResult.of(config, receive, permission, present)

    @Test
    fun aNewUserHasReceiveSmsOffAndTheFilterOff() {
        assertEquals(Outcome.RECEIVE_OFF, result(FilterConfig(), receive = false).outcome)
        assertEquals(Outcome.FILTER_OFF, result(FilterConfig()).outcome)
        assertEquals(FilterMode.BLOCK_LIST, FilterConfig().mode)
    }

    @Test
    fun receiveSmsComesBeforeThePermissionAndTheFilter() {
        val c = config(rules = listOf(rule), slots = listOf(1))
        assertEquals(Outcome.RECEIVE_OFF, result(c, receive = false, permission = false, present = listOf(0)).outcome)
        assertEquals(Outcome.NO_SMS_PERMISSION, result(c, permission = false, present = listOf(0)).outcome)
        assertEquals(Outcome.NO_SMS_PERMISSION, result(config(enabled = false), permission = false).outcome)
    }

    @Test
    fun aFilterThatIsOffIgnoresTheSimSelection() {
        val c = config(enabled = false, slots = listOf(1), rules = listOf(rule))
        assertEquals(SMSFilterResult(Outcome.FILTER_OFF), result(c, present = listOf(0)))
        assertFalse(result(c).rulesInUse)
    }

    @Test
    fun withoutRulesBothModesForwardEverySms() {
        FilterMode.values().forEach {
            assertEquals(SMSFilterResult(Outcome.FORWARDS_ALL), result(config(mode = it)))
        }
    }

    @Test
    fun rulesFollowTheMode() {
        val allow = result(config(mode = FilterMode.ALLOW_LIST, rules = listOf(rule, rule)))
        val block = result(config(mode = FilterMode.BLOCK_LIST, rules = listOf(rule)))
        assertEquals(SMSFilterResult(Outcome.FORWARDS_ONLY_MATCHES, ruleCount = 2), allow)
        assertEquals(SMSFilterResult(Outcome.FORWARDS_ALL_EXCEPT_MATCHES, ruleCount = 1), block)
        assertTrue(allow.rulesInUse && block.rulesInUse)
    }

    @Test
    fun namesOnlySelectedSimsThatAreInTheDevice() {
        assertEquals(listOf(0), result(config(slots = listOf(0))).simSlots)
        assertEquals(listOf(0), result(config(slots = listOf(1, 0)), present = listOf(0)).simSlots)
    }

    @Test
    fun aRemovedSelectedSimIsReportedOnlyWhenTheSimsAreKnown() {
        val c = config(slots = listOf(1), rules = listOf(rule))
        assertEquals(Outcome.NO_SELECTED_SIM, result(c, present = listOf(0)).outcome)
        assertEquals(Outcome.NO_SELECTED_SIM, result(c, present = emptyList()).outcome)
        assertFalse(result(c, present = listOf(0)).rulesInUse)
        assertEquals(listOf(1), result(c, present = null).simSlots)
    }

    @Test
    fun aMissingSimSelectionMeansEverySim() {
        assertEquals(SMSFilterResult(Outcome.FORWARDS_ALL), result(config(slots = null), present = emptyList()))
    }

    @Test
    fun theTextAgreesWithTheFilter() {
        for (enabled in listOf(true, false)) for (mode in FilterMode.values())
            for (slots in listOf(emptyList(), listOf(0), listOf(1), listOf(0, 1)))
                for (rules in listOf(emptyList(), listOf(rule))) for (present in listOf(listOf(0), listOf(0, 1))) {
                    val c = config(enabled, mode, slots, rules)
                    val r = result(c, present = present)
                    for (slot in present) for (matches in listOf(true, false)) {
                        val simAllowed = r.simSlots.isEmpty() || slot in r.simSlots
                        val expected = when (r.outcome) {
                            Outcome.FILTER_OFF -> true
                            Outcome.NO_SELECTED_SIM -> false
                            Outcome.FORWARDS_ALL -> simAllowed
                            Outcome.FORWARDS_ONLY_MATCHES -> simAllowed && matches
                            Outcome.FORWARDS_ALL_EXCEPT_MATCHES -> simAllowed && !matches
                            else -> error("not reachable here")
                        }
                        val sender = if (matches) "MYBANK" else "OTHER"
                        val forwarded = SMSFilterHelper.decide(c, sender, "hi", slot) == Decision.PROCESS
                        assertEquals("$enabled $mode $slots $rules $present slot $slot $matches", expected, forwarded)
                    }
                }
    }
}
