package com.vernu.sms.helpers

/** What the phone says about one active SIM at one moment. Null means not known. */
data class SimRead(
    val subscriptionId: Int? = null,
    /** Zero-based: 0 is SIM 1. */
    val slot: Int? = null,
    val carrierName: String? = null,
    val displayName: String? = null,
    val countryIso: String? = null,
    val simState: String? = null,
    val serviceState: String? = null,
    val signalLevel: Int? = null,
    val roaming: Boolean? = null,
    val esim: Boolean? = null,
)

data class SimReading(
    val permission: Boolean = true,
    val telephony: Boolean = true,
    val airplaneMode: Boolean = false,
    /** Empty also when the phone service did not answer, so it never proves "no SIM" alone. */
    val sims: List<SimRead> = emptyList(),
    /** The card state of each slot, by slot. */
    val slotStates: List<String?> = emptyList(),
)

enum class SimProblem(val blocksSending: Boolean, val rowText: String, val title: String, val fix: String) {
    PIN_LOCKED(true, "Locked. Enter the SIM PIN on the phone", "SIM is locked",
        "Enter the SIM PIN on the phone. This SIM cannot send before that."),
    PUK_LOCKED(true, "Blocked. Ask the carrier for the PUK code", "SIM is blocked",
        "The PIN was wrong too many times. Ask the carrier for the PUK code, then enter it on the phone."),
    CARRIER_LOCKED(true, "This phone is locked to another carrier", "Phone is locked to a carrier",
        "Use a SIM from that carrier, or ask the carrier to unlock the phone."),
    NOT_ACCEPTED(true, "This phone does not accept this SIM", "SIM not accepted",
        "The carrier limits which SIMs work in this phone. Ask the carrier."),
    DISABLED(true, "SIM disabled. Ask the carrier for a new one", "SIM is disabled",
        "This SIM does not work any more. Ask the carrier for a new one."),
    CARD_ERROR(true, "SIM not working. Restart the phone", "SIM is not working",
        "Restart the phone. If that does not help, take the SIM out and put it back, or ask the carrier."),

    // Wi-Fi calling can send SMS with no service, so this one never says "cannot"
    NO_SERVICE(false, "No service. Messages may fail", "No service",
        "Messages from this SIM may fail. Check the coverage, and ask the carrier if the SIM is active."),
}

/** One row of the SIM Cards section, with what its popup shows. */
data class SimRow(
    val key: String,
    /** Zero-based and checked: null when the phone did not report a usable slot. */
    val slot: Int?,
    val subscriptionId: Int?,
    val name: String?,
    val problem: SimProblem? = null,
    val dimmed: Boolean = false,
    val inService: Boolean = false,
    val signalLevel: Int? = null,
    val countryIso: String? = null,
    val esim: Boolean? = null,
    val roaming: Boolean = false,
) {
    /** The number in the sim field of a request: 1 is SIM 1. */
    val sim: Int? get() = slot?.let { it + 1 }
}

sealed interface SimSection {
    /** Nothing read yet. Draws nothing, like [Hidden], but an open popup stays. */
    data object Loading : SimSection
    data object Hidden : SimSection
    data object NoSim : SimSection
    data class Cards(val airplaneMode: Boolean, val rows: List<SimRow>) : SimSection

    /** False when no SIM of this phone can send now. Unknown counts as true. */
    val canSend: Boolean
        get() = when (this) {
            Loading, Hidden -> true
            NoSim -> false
            is Cards -> if (airplaneMode) rows.any { it.inService && it.problem?.blocksSending != true }
                        else rows.isEmpty() || rows.any { it.problem?.blocksSending != true }
        }
}

/**
 * Turns SIM readings into what the home screen shows. Display only: no send
 * ever reads it. Android reports passing states while a SIM starts or the phone
 * service restarts, so a claim that could be a false alarm shows only after it
 * held for [CONFIRM_MS].
 */
class SimStatus {
    private var since = emptyMap<String, Long>()
    private var last: SimSection = SimSection.Loading
    private var unclear = 0
    private var airplaneMode = false

    fun update(reading: SimReading, nowMs: Long): SimSection {
        last = next(reading, nowMs)
        return last
    }

    private fun next(r: SimReading, nowMs: Long): SimSection {
        // The radio starts again when airplane mode ends, so what held before proves nothing
        if (r.airplaneMode != airplaneMode) since = emptyMap()
        airplaneMode = r.airplaneMode
        val claims = claims(r)
        since = claims.associateWith { since[it] ?: nowMs }
        fun confirmed(claim: String) = since[claim]?.let { nowMs - it >= CONFIRM_MS } == true

        if (!r.permission || (!r.telephony && r.sims.isEmpty())) {
            unclear = 0
            return SimSection.Hidden
        }
        val faulty = faultySlots(r)
        if (r.sims.isEmpty() && faulty.isEmpty()) {
            if (r.airplaneMode) {
                unclear = 0
                return SimSection.Cards(true, emptyList())
            }
            if (confirmed(NO_SIM)) {
                unclear = 0
                return SimSection.NoSim
            }
            // Not proven: keep what was there, but not for long
            unclear++
            return if (unclear >= MAX_UNCLEAR) SimSection.Hidden else lastFor(r)
        }
        unclear = 0
        val rows = r.sims.map { row(it, r.airplaneMode, ::confirmed) } +
            faulty.filter { (slot, _) -> confirmed("$FAULT$slot") }
                .map { (slot, problem) -> SimRow(key = "slot:$slot", slot = slot, subscriptionId = null, name = null, problem = problem) }
        // Only a fault that is not confirmed yet
        if (rows.isEmpty() && !r.airplaneMode) return lastFor(r)
        return SimSection.Cards(r.airplaneMode, rows.sortedBy { it.slot ?: Int.MAX_VALUE })
    }

    /** What was shown, without an airplane message that is no longer true. */
    private fun lastFor(r: SimReading): SimSection {
        val cards = last as? SimSection.Cards ?: return last
        if (cards.airplaneMode == r.airplaneMode) return last
        if (cards.rows.isEmpty()) return SimSection.Hidden
        return SimSection.Cards(r.airplaneMode, cards.rows.map { it.copy(dimmed = r.airplaneMode && !it.inService) })
    }

    private fun row(s: SimRead, airplaneMode: Boolean, confirmed: (String) -> Boolean): SimRow {
        val slot = SimReport.usableSlotIndex(s.slot)
        val id = SimReport.usableSubscriptionId(s.subscriptionId)
        val inService = s.serviceState == IN_SERVICE
        val cardProblem = CARD_PROBLEMS[s.simState]
        return SimRow(
            key = id?.let { "id:$it" } ?: "slot:$slot",
            slot = slot,
            subscriptionId = id,
            name = name(s, airplaneMode),
            problem = cardProblem ?: SimProblem.NO_SERVICE.takeIf { !airplaneMode && confirmed(noService(s)) },
            dimmed = airplaneMode && !inService,
            inService = inService,
            signalLevel = s.signalLevel?.coerceIn(0, 4),
            countryIso = clean(s.countryIso),
            esim = s.esim,
            roaming = s.roaming == true,
        )
    }

    // Android writes "No service" or "Emergency calls only" over the carrier name
    // while the SIM has no service, so the name on the phone is used then
    private fun name(s: SimRead, airplaneMode: Boolean): String? {
        val display = clean(s.displayName)?.takeIf { !GENERIC_NAME.matches(it) }
        val disturbed = airplaneMode || (s.serviceState != null && s.serviceState != IN_SERVICE)
        return if (disturbed) display else clean(s.carrierName) ?: display
    }

    private fun claims(r: SimReading): Set<String> = buildSet {
        if (!r.airplaneMode && r.sims.isEmpty() && r.slotStates.isNotEmpty() && r.slotStates.all { it in EMPTY_STATES }) add(NO_SIM)
        if (!r.airplaneMode) r.sims.filter { it.serviceState in NO_SERVICE_STATES }.forEach { add(noService(it)) }
        faultySlots(r).forEach { (slot, _) -> add("$FAULT$slot") }
    }

    /** Slots with a card that Android left out of the active SIMs because it is locked or broken. */
    private fun faultySlots(r: SimReading): List<Pair<Int, SimProblem>> {
        val listed = r.sims.mapNotNull { SimReport.usableSlotIndex(it.slot) }.toSet()
        // A listed SIM with no slot could be any of them
        if (r.sims.any { SimReport.usableSlotIndex(it.slot) == null }) return emptyList()
        return r.slotStates.mapIndexedNotNull { slot, state ->
            CARD_PROBLEMS[state]?.takeIf { slot !in listed && SimReport.usableSlotIndex(slot) != null }?.let { slot to it }
        }
    }

    private fun noService(s: SimRead) = "service:${s.subscriptionId}"

    private fun clean(text: String?): String? = text?.trim()?.takeIf { it.isNotEmpty() }

    companion object {
        const val CONFIRM_MS = 4_000L
        const val READ_EVERY_MS = 5_000L
        private const val MAX_UNCLEAR = 3
        private const val NO_SIM = "no-sim"
        private const val FAULT = "fault:"
        private const val IN_SERVICE = "IN_SERVICE"
        private val EMPTY_STATES = setOf("ABSENT", "NOT_READY")
        private val NO_SERVICE_STATES = setOf("OUT_OF_SERVICE", "EMERGENCY_ONLY", "POWER_OFF")
        private val GENERIC_NAME = Regex("(SIM|CARD) ?\\d+", RegexOption.IGNORE_CASE)
        private val CARD_PROBLEMS = mapOf(
            "PIN_REQUIRED" to SimProblem.PIN_LOCKED,
            "PUK_REQUIRED" to SimProblem.PUK_LOCKED,
            "NETWORK_LOCKED" to SimProblem.CARRIER_LOCKED,
            "CARD_RESTRICTED" to SimProblem.NOT_ACCEPTED,
            "PERM_DISABLED" to SimProblem.DISABLED,
            "CARD_IO_ERROR" to SimProblem.CARD_ERROR,
        )
    }
}
