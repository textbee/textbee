package com.vernu.sms.helpers

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.net.URLEncoder
import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

// Sign in with textbee: reads the server answers and decides the next step. The server owns the texts,
// the app's own texts are only used when an answer has none.
object DeviceLink {
    const val DEFAULT_POLL_SECONDS = 3.0
    const val MIN_POLL_SECONDS = 2.0
    const val MAX_POLL_SECONDS = 30.0

    // A sign-in that takes longer than this is given up
    const val MAX_WAIT_MS = 45 * 60_000L

    // An approved sign-in whose last step did not succeed within this time is dropped
    const val MAX_FINISH_MS = 24 * 3_600_000L

    // A clock set back by more than this ends the wait
    private const val CLOCK_SLACK_MS = 60_000L

    // The server's time left is trusted up to the longest wait
    const val MAX_SERVER_SECONDS = MAX_WAIT_MS / 1000

    // Time left from expiresAt and the phone clock is trusted only within the life of one code
    const val MAX_CLOCK_SECONDS = 600L

    // Below this the time left shows in the warning colour
    const val SHORT_TIME_SECONDS = 60L

    const val FALLBACK_MANUAL_URL = "app.textbee.dev/link-device"

    const val UNAVAILABLE = "Sign-in is not available right now. Use an API key instead."
    const val NO_CONNECTION = "No internet connection. Check your network and retry."
    const val TOO_MANY = "Too many sign-in requests. Try again later."
    const val DENIED = "The request was cancelled."
    const val EXPIRED = "The code expired. Tap \"Sign in with textbee\" to try again."
    const val NOT_FOUND = "This sign-in request was not found. Start again."
    const val UNEXPECTED = "Something went wrong. Start again."
    const val FINISH_FAILED = "Could not finish the connection. Check your internet connection."
    const val DEVICE_REMOVED = "That device was removed. Sign in again."
    const val NO_LONGER_CONNECTED = "This phone is no longer connected. Sign in again."
    const val NOT_SAVED = "Could not save the sign-in on this phone. Free some storage and try again."
    const val CONNECTION_NOT_SAVED = "Could not save the connection on this phone. Free some storage and try again."

    // Reason phrases of HTTP codes. Sent alone, they tell the user nothing.
    private val REASON_PHRASES = setOf(
        "bad request", "unauthorized", "payment required", "forbidden", "not found", "method not allowed",
        "not acceptable", "request timeout", "conflict", "gone", "payload too large", "unsupported media type",
        "unprocessable entity", "too many requests", "internal server error", "not implemented", "bad gateway",
        "service unavailable", "gateway timeout",
    )
    private val EXCEPTION_NAME = Regex("\\b[A-Z][A-Za-z]*(Exception|Error)\\b")
    private val NO_ROUTE = Regex("^Cannot (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) ")

    private val DEVICE_ID_PATTERN = Regex("^[A-Za-z0-9_-]{1,64}$")

    data class LinkRequest(
        val displayCode: String,
        val linkUrl: String?,
        val manualUrl: String,
        val pollToken: String,
        val pollSeconds: Double?,
        val autoOpenBrowser: Boolean,
        // Seconds the code still works when the answer arrived, or null when the answer does not say
        val secondsLeft: Long? = null,
    )

    sealed class CreateResult {
        data class Ready(val request: LinkRequest) : CreateResult()

        // Sign-in cannot be used now: the API key tabs open with this text
        data class UseApiKey(val message: String) : CreateResult()

        // Worth another try later
        data class Failed(val message: String) : CreateResult()
    }

    data class Approved(
        val apiKey: String,
        val deviceId: String,
        val deviceName: String?,
        // Sent as accountEmail; display text, not always an email
        val accountLabel: String?,
        val reconnected: Boolean,
        val enable: Boolean,
        // The server suggests asking to receive SMS during setup. Missing means no.
        val suggestReceiveSms: Boolean = false,
    )

    enum class PollStep { WAIT, SLOW_DOWN, APPROVED, DENIED, EXPIRED, RESTART, STOP }

    data class PollResult(
        val step: PollStep,
        val message: String? = null,
        val pollSeconds: Double? = null,
        val approved: Approved? = null,
    )

    enum class FinishStep { DONE, RETRY, END }

    data class FinishResult(val step: FinishStep, val message: String? = null)

    /** The answer to the create call. A null code means no answer arrived. */
    fun createResult(httpCode: Int?, body: String?, nowMs: Long = System.currentTimeMillis()): CreateResult {
        if (httpCode == null) return CreateResult.Failed(NO_CONNECTION)
        if (httpCode in 200..299) {
            val data = data(body) ?: return CreateResult.UseApiKey(UNAVAILABLE)
            val code = data.text("displayCode")
            val token = data.text("pollToken")
            if (code == null || token == null) return CreateResult.UseApiKey(UNAVAILABLE)
            return CreateResult.Ready(
                LinkRequest(
                    displayCode = code,
                    linkUrl = data.text("linkUrl")?.takeIf { isSafeLinkUrl(it) },
                    manualUrl = data.text("manualUrl") ?: FALLBACK_MANUAL_URL,
                    pollToken = token,
                    pollSeconds = data.number("pollIntervalSeconds"),
                    autoOpenBrowser = data.flag("autoOpenBrowser") == true,
                    secondsLeft = codeSecondsLeft(data.number("secondsLeft"), isoTimeMs(data.text("expiresAt")), nowMs),
                )
            )
        }
        if (httpCode == 429) return CreateResult.Failed(serverText(body) ?: TOO_MANY)
        // A server without sign-in answers 404, and a generic 5xx text says nothing useful
        val ownText = httpCode == 404 || (httpCode in 500..599 && httpCode != 503)
        return CreateResult.UseApiKey(if (ownText) UNAVAILABLE else serverText(body) ?: UNAVAILABLE)
    }

    /** The answer to a poll. A null code means no answer arrived. */
    fun pollResult(httpCode: Int?, body: String?): PollResult = when {
        httpCode == null || httpCode in 500..599 -> PollResult(PollStep.WAIT)
        httpCode == 429 -> PollResult(PollStep.SLOW_DOWN)
        httpCode == 404 -> PollResult(PollStep.RESTART, serverText(body) ?: NOT_FOUND)
        httpCode in 200..299 -> pollAnswer(data(body))
        else -> PollResult(PollStep.STOP, serverText(body) ?: UNEXPECTED)
    }

    private fun pollAnswer(data: JsonObject?): PollResult {
        if (data == null) return PollResult(PollStep.STOP, UNEXPECTED)
        val message = data.text("message")
        return when (data.text("status")) {
            "pending" -> PollResult(PollStep.WAIT, pollSeconds = data.number("pollIntervalSeconds"))
            "denied" -> PollResult(PollStep.DENIED, message ?: DENIED)
            "expired" -> PollResult(PollStep.EXPIRED, message ?: EXPIRED)
            "approved" -> approved(data)?.let { PollResult(PollStep.APPROVED, approved = it) }
                ?: PollResult(PollStep.STOP, UNEXPECTED)
            else -> PollResult(PollStep.STOP, message ?: UNEXPECTED)
        }
    }

    private fun approved(data: JsonObject): Approved? {
        val apiKey = data.text("apiKey")?.takeIf { ApiKeyInput.problem(it) == null } ?: return null
        val deviceId = data.text("deviceId")?.takeIf { DEVICE_ID_PATTERN.matches(it) } ?: return null
        return Approved(
            apiKey = apiKey,
            deviceId = deviceId,
            deviceName = data.text("deviceName"),
            accountLabel = data.text("accountEmail"),
            reconnected = data.flag("reconnected") == true,
            enable = data.flag("enable") == true,
            suggestReceiveSms = data.flag("suggestReceiveSms") == true,
        )
    }

    /** The answer to the push address call that finishes the connect. */
    fun finishResult(httpCode: Int?, body: String?): FinishResult = when {
        httpCode != null && httpCode in 200..299 -> FinishResult(FinishStep.DONE)
        httpCode == 404 -> FinishResult(FinishStep.END, DEVICE_REMOVED)
        // Our API says the key was revoked or limited, so trying again cannot help. A page that is
        // not JSON comes from the network edge in front of the server and is worth another try.
        (httpCode == 401 || httpCode == 403) && parseObject(body) != null ->
            FinishResult(FinishStep.END, NO_LONGER_CONNECTED)
        httpCode == null || httpCode in 500..599 -> FinishResult(FinishStep.RETRY, FINISH_FAILED)
        else -> FinishResult(FinishStep.RETRY, serverText(body) ?: FINISH_FAILED)
    }

    /** The wait before the next poll: the server's interval within 2 and 30 seconds, twice that when asked to slow down. */
    fun pollDelayMs(serverSeconds: Double?, slowDown: Boolean = false): Long {
        val seconds = (serverSeconds?.takeIf { !it.isNaN() } ?: DEFAULT_POLL_SECONDS)
            .coerceIn(MIN_POLL_SECONDS, MAX_POLL_SECONDS)
        return (seconds * 1000).toLong() * (if (slowDown) 2 else 1)
    }

    fun waitTimeUp(startedAtMs: Long, nowMs: Long): Boolean =
        nowMs - startedAtMs >= MAX_WAIT_MS || nowMs < startedAtMs - CLOCK_SLACK_MS

    fun finishTimeUp(startedAtMs: Long, nowMs: Long): Boolean =
        nowMs - startedAtMs >= MAX_FINISH_MS || nowMs < startedAtMs - CLOCK_SLACK_MS

    /**
     * Seconds the code still works: the server's secondsLeft, else its expiresAt minus the phone clock.
     * Null when the answer has neither, or when the phone clock is clearly wrong. Only shown: the server
     * decides when the code expires.
     */
    fun codeSecondsLeft(serverSeconds: Double?, expiresAtMs: Long?, nowMs: Long): Long? {
        serverSeconds?.takeIf { !it.isNaN() }?.let {
            return it.coerceIn(0.0, MAX_SERVER_SECONDS.toDouble()).toLong()
        }
        val leftMs = expiresAtMs?.let { it - nowMs } ?: return null
        // A new code that has already ended, or works longer than any code, means a wrong phone clock
        return if (leftMs <= 0 || leftMs > MAX_CLOCK_SECONDS * 1000) null else leftMs / 1000
    }

    /** Time left and full length of a countdown, in seconds and milliseconds. */
    data class Countdown(val secondsLeft: Long, val totalMs: Long)

    /** The countdown of a saved sign-in after a restart, from the phone clock. Null for a save without an end time. */
    fun restoredCountdown(codeEndsAtMs: Long?, startedAtMs: Long, nowMs: Long): Countdown? {
        val endsAt = codeEndsAtMs ?: return null
        return Countdown(
            secondsLeft = ((endsAt - nowMs) / 1000).coerceIn(0L, MAX_SERVER_SECONDS),
            totalMs = (endsAt - startedAtMs).coerceIn(0L, MAX_SERVER_SECONDS * 1000),
        )
    }

    /** Whole seconds until [endsAtMs], rounded up and never below 0. */
    fun countdownSeconds(endsAtMs: Long, nowMs: Long): Long = ((endsAtMs - nowMs + 999) / 1000).coerceAtLeast(0L)

    /** Milliseconds until the shown second changes, or null when the time is up. */
    fun nextTickMs(leftMs: Long): Long? = if (leftMs <= 0) null else (leftMs - 1) % 1000 + 1

    /** For example "9:41 left". At 0 the screen shows no time. */
    fun timeLeftText(seconds: Long): String {
        val s = seconds.coerceAtLeast(0L)
        return "${s / 60}:${(s % 60).toString().padStart(2, '0')} left"
    }

    /** The part of the bar that stays filled, from 0 to 1. */
    fun timeLeftFraction(leftMs: Long, totalMs: Long): Float =
        if (totalMs <= 0L) 0f else (leftMs.toFloat() / totalMs).coerceIn(0f, 1f)

    fun isTimeShort(seconds: Long): Boolean = seconds < SHORT_TIME_SECONDS

    /** The time left for screen readers, for example "9 minutes 41 seconds left". */
    fun timeLeftDescription(seconds: Long): String {
        val s = seconds.coerceAtLeast(0L)
        val minutes = s / 60
        val rest = s % 60
        val parts = listOfNotNull(
            if (minutes > 0) "$minutes ${if (minutes == 1L) "minute" else "minutes"}" else null,
            if (rest > 0 || minutes == 0L) "$rest ${if (rest == 1L) "second" else "seconds"}" else null,
        )
        return parts.joinToString(" ") + " left"
    }

    /** Milliseconds of a time such as 2026-11-26T12:10:00.000Z, or null. Without java.time, which needs API 26. */
    fun isoTimeMs(text: String?): Long? {
        if (text == null) return null
        for (pattern in ISO_PATTERNS) {
            val format = SimpleDateFormat(pattern, Locale.US).apply {
                timeZone = TimeZone.getTimeZone("UTC")
                isLenient = false
            }
            val position = ParsePosition(0)
            val date = format.parse(text, position)
            if (date != null && position.index == text.length) return date.time
        }
        return null
    }

    private val ISO_PATTERNS = listOf("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'")

    enum class VisibilityStep { START, POLL_NOW, KEEP, STOP }

    /**
     * What the poll loop does when the waiting screen is shown or hidden. A poll that is already asked
     * is always read to the end, and no second loop starts beside it.
     */
    fun visibilityStep(visible: Boolean, loopRunning: Boolean, pollInFlight: Boolean): VisibilityStep = when {
        pollInFlight -> VisibilityStep.KEEP
        visible && !loopRunning -> VisibilityStep.START
        // Waiting between two polls: ask at once
        visible -> VisibilityStep.POLL_NOW
        loopRunning -> VisibilityStep.STOP
        else -> VisibilityStep.KEEP
    }

    /**
     * A sign-in screen that opens with no sign-in in progress was restored after Android stopped the app.
     * On a connected phone it goes on to where "Continue" leads, else back to the connect step.
     */
    fun continuesAfterRestore(startedWithoutSignIn: Boolean, deviceId: String?, apiKey: String?): Boolean =
        startedWithoutSignIn && !deviceId.isNullOrEmpty() && !apiKey.isNullOrEmpty()

    /**
     * The receive settings to clear when a sign-in connects this phone. A sign-in as another device, maybe in
     * another account, turns receiving off. A reconnect to the same device keeps the user's choice.
     */
    fun receiveKeysToClear(storedDeviceId: String?, approvedDeviceId: String?): Set<String> =
        if (!storedDeviceId.isNullOrEmpty() && storedDeviceId == approvedDeviceId) emptySet()
        else DeviceDisconnect.RECEIVE_KEYS

    /** The text of a failed last step. An approval that is only in memory says so first, since a restart loses it. */
    fun finishFailureText(approvalSaved: Boolean, message: String?): String =
        if (!approvalSaved) NOT_SAVED else message ?: FINISH_FAILED

    /** A poll answer counts only for the sign-in it was asked for, not for one started after a Cancel. */
    fun isSameAttempt(currentPollToken: String?, polledToken: String): Boolean =
        currentPollToken != null && currentPollToken == polledToken

    /**
     * The approval link as this phone opens it. The marker lets the page send the user back to this app
     * with textbee://device-link/done. Links shown for another device stay as the server sent them.
     */
    fun appLink(url: String, appId: String): String {
        val hashAt = url.indexOf('#')
        val base = if (hashAt >= 0) url.substring(0, hashAt) else url
        val fragment = if (hashAt >= 0) url.substring(hashAt) else ""
        val separator = when {
            !base.contains('?') -> "?"
            base.endsWith("?") || base.endsWith("&") -> ""
            else -> "&"
        }
        return base + separator + "from=app&app=" + URLEncoder.encode(appId, "UTF-8") + fragment
    }

    /** The link the approval page opens to bring the app forward. It carries no data, so all else is ignored. */
    fun isReturnLink(scheme: String?, host: String?, path: String?): Boolean =
        scheme == "textbee" && host == "device-link" && path == "/done"

    /**
     * A return link that starts a new sign-in screen with no sign-in to show opens the app's normal start,
     * so a connected phone never lands on the welcome step.
     */
    fun returnOpensAppStart(restored: Boolean, hasActiveSession: Boolean): Boolean = !restored && !hasActiveSession

    /**
     * Reconnect mode comes from the intent, or from the sign-in in progress when Android started the screen
     * again without it. With neither, it is a first setup, which goes on to the setup steps.
     */
    fun addsApiKey(fromIntent: Boolean, fromSignIn: Boolean): Boolean = fromIntent || fromSignIn

    /** At most [max] characters, never cutting a character that takes two UTF-16 units in half. */
    fun cut(text: String, max: Int): String {
        if (text.length <= max) return text
        val end = if (max > 0 && Character.isHighSurrogate(text[max - 1])) max - 1 else max
        return text.substring(0, end)
    }

    /** Only a web address over https is opened. */
    fun isSafeLinkUrl(url: String?): Boolean =
        url != null && url.length > "https://".length && url.startsWith("https://", ignoreCase = true) &&
            url.none { it.isWhitespace() || it.isISOControl() }

    /** The text of an error answer: its `error`, else its `message`. A bare reason phrase or a framework error name counts as no text. */
    fun serverText(body: String?): String? {
        val json = parseObject(body) ?: return null
        return listOfNotNull(json.text("error"), json.text("message")).firstOrNull { isForPeople(it) }
    }

    fun isForPeople(text: String): Boolean {
        val plain = text.trim().trimEnd('.').lowercase()
        return plain.isNotEmpty() && plain !in REASON_PHRASES &&
            !EXCEPTION_NAME.containsMatchIn(text) && !NO_ROUTE.containsMatchIn(text)
    }

    private fun data(body: String?): JsonObject? =
        parseObject(body)?.get("data")?.takeIf { it.isJsonObject }?.asJsonObject

    private fun parseObject(body: String?): JsonObject? = try {
        if (body.isNullOrBlank()) null
        else JsonParser.parseString(body).takeIf { it.isJsonObject }?.asJsonObject
    } catch (e: Exception) {
        null
    }

    // Each field is read on its own, so one field of an unexpected type leaves the others usable
    private fun JsonObject.text(name: String): String? =
        get(name)?.takeIf { it.isJsonPrimitive && !it.asJsonPrimitive.isBoolean }?.asString?.trim()?.takeIf { it.isNotEmpty() }

    private fun JsonObject.number(name: String): Double? =
        get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asDouble

    private fun JsonObject.flag(name: String): Boolean? =
        get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean
}
