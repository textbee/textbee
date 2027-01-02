package com.vernu.sms.helpers

import android.content.Context
import android.os.PowerManager
import android.util.Log
import com.google.gson.JsonElement
import com.vernu.sms.ApiManager
import com.vernu.sms.AppConstants
import com.vernu.sms.TextbeeUtils
import com.vernu.sms.dtos.ClaimMessagesInputDTO
import com.vernu.sms.workers.SmsSendWorker
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

// Asks the server for messages to send and hands them to the normal send
// path. Runs only when the server has switched it on. Each call is one
// request; a failed request waits for the next doorbell.
object PullClient {
    private const val TAG = "PullClient"
    const val MAX_LIMIT = 25
    // Never hold more than this much sending work on the phone
    const val WINDOW_MS = 5 * 60 * 1000L
    // Each claimed send counts as at least this much work, so about 50
    // sends are queued at most, also with a short send gap
    const val MIN_SEND_GAP_MS = 6_000L
    const val MAX_RETRY_AFTER_MS = 60 * 60 * 1000L
    const val DRAIN = "drain"
    // The interval of the sticky service, or of the open app
    const val POLL = "poll"
    private const val WAKELOCK_MS = 30_000L
    // Shorter than the wakelock, so the reply is handled while it is held
    private const val CALL_TIMEOUT_SECONDS = 25L

    private val PULL_OFF_CODES = setOf(403, 404, 405, 410)

    // Longest time the CPU stays awake for the sends of one claim, and the time after the last one
    const val MAX_SEND_HOLD_MS = WINDOW_MS + 60_000L
    const val SEND_HOLD_MARGIN_MS = 30_000L

    private val running = AtomicBoolean(false)

    // Polls repeat every minute, so only the first failure in a row is logged
    @Volatile
    private var pollFailing = false

    // One lock for all claims, so a later claim extends it
    @Volatile
    private var sendHold: PowerManager.WakeLock? = null

    // How many messages fit in the window. aheadMs is the sending work
    // already queued. An idle queue always gets at least one.
    fun claimLimit(aheadMs: Long, gapMs: Long): Int {
        val gap = maxOf(gapMs, MIN_SEND_GAP_MS)
        val room = WINDOW_MS - maxOf(aheadMs, 0L)
        if (room <= 0) return 0
        return ((room + gap - 1) / gap).coerceIn(0L, MAX_LIMIT.toLong()).toInt()
    }

    // The limit for a claim now, or 0 when no claim may be made
    fun plan(
        reason: String, nowMs: Long, lastClaimMs: Long, nextClaimMs: Long,
        more: Boolean, aheadMs: Long, gapMs: Long,
        minGapMs: Long = DeviceConfig.CLAIM_MIN_GAP_SECONDS.default * 1000L,
    ): Int {
        // A value far in the future can only come from a clock change
        if (nowMs < nextClaimMs && nextClaimMs - nowMs <= MAX_RETRY_AFTER_MS) return 0
        if (reason == DRAIN) {
            // Refill in batches, not once per finished send
            if (!more || aheadMs > WINDOW_MS / 2) return 0
        } else if (nowMs - lastClaimMs in 0 until minGapMs) {
            return 0
        }
        return claimLimit(aheadMs, gapMs)
    }

    // A time stored before the clock was set back lies too far in the future. 0 for setAtMs means a
    // value of an older build, which counts.
    fun storedUntil(untilMs: Long, setAtMs: Long, nowMs: Long): Long = if (nowMs < setAtMs) 0L else untilMs

    // How long the CPU must stay awake until the last claimed send ran. A send that is due at once
    // is expedited and needs no help, and one that comes after the longest hold gets none.
    fun sendHoldMs(enqueued: Int, queuedAheadMs: Long, gapMs: Long): Long {
        val lastDueMs = queuedAheadMs - gapMs
        if (enqueued == 0 || lastDueMs <= 0) return 0L
        val firstDueMs = lastDueMs - (enqueued - 1) * gapMs
        val nextDueMs = if (firstDueMs > 0) firstDueMs else gapMs
        return if (nextDueMs > MAX_SEND_HOLD_MS) 0L else minOf(lastDueMs + SEND_HOLD_MARGIN_MS, MAX_SEND_HOLD_MS)
    }

    // The id of the next claim, null for a new one. kept: it was already used again for a message
    // that could not be queued.
    data class ClaimId(val id: String?, val kept: Boolean = false)

    enum class ClaimEnd {
        // Ask for the same messages again
        NO_REPLY,
        HANDLED,
        NOT_ALL_QUEUED,
    }

    // Kept only once, so one message that can never be queued does not hold up all later ones
    fun nextClaimId(used: ClaimId, end: ClaimEnd): ClaimId = when {
        end == ClaimEnd.NO_REPLY -> used
        end == ClaimEnd.NOT_ALL_QUEUED && !used.kept -> used.copy(kept = true)
        else -> ClaimId(null)
    }

    // 429 only means too soon after the last claim, so the next finished send asks again
    fun keepsMore(code: Int): Boolean = code == 429

    // A claim reply without a config object leaves the stored config as it is
    fun readsConfig(config: JsonElement?): Boolean = config?.isJsonObject == true

    // For callers on the main thread: the claim runs on its own thread
    @JvmStatic
    fun claimNow(context: Context, reason: String) = start(context, reason, inline = false)

    // For callers on a worker thread: returns when the claimed messages are queued
    @JvmStatic
    fun claimBlocking(context: Context, reason: String) = start(context, reason, inline = true)

    private fun start(context: Context, reason: String, inline: Boolean) {
        val appContext = context.applicationContext
        try {
            if (!isActive(appContext)) return
            if (!running.compareAndSet(false, true)) return
        } catch (e: Exception) {
            Log.w(TAG, "Claim ($reason) not started: ${e.message}")
            return
        }
        var wakeLock: PowerManager.WakeLock? = null
        try {
            val limit = planNow(appContext, reason)
            if (limit <= 0) {
                running.set(false)
                return
            }
            wakeLock = acquireWakeLock(appContext, "textbee:pull-claim", WAKELOCK_MS)
            val heldLock = wakeLock
            val work = Runnable {
                try {
                    claim(appContext, reason, limit)
                } catch (e: Exception) {
                    TextbeeUtils.logException(e, "Claim failed")
                } finally {
                    release(heldLock)
                    running.set(false)
                }
            }
            if (inline) work.run() else Thread(work, "pull-claim").start()
        } catch (e: Throwable) {
            release(wakeLock)
            running.set(false)
            Log.w(TAG, "Claim ($reason) not started: ${e.message}")
        }
    }

    private fun isActive(context: Context): Boolean {
        if (!DeviceConfig.pullEnabled(context)) return false
        if (deviceId(context).isEmpty() || apiKey(context).isEmpty()) return false
        return SharedPreferenceHelper.getSharedPreferenceBoolean(
            context, AppConstants.SHARED_PREFS_GATEWAY_ENABLED_KEY, false
        )
    }

    private fun planNow(context: Context, reason: String): Int {
        val now = System.currentTimeMillis()
        return plan(
            reason, now,
            lastClaimMs(context),
            nextClaimMs(context, now),
            SharedPreferenceHelper.getSharedPreferenceBoolean(
                context, AppConstants.SHARED_PREFS_PULL_MORE_KEY, false
            ),
            aheadMs(context, now), sendGapMs(context),
            DeviceConfig.claimMinGapSeconds(context) * 1000L,
        )
    }

    private fun nextClaimMs(context: Context, now: Long): Long = storedUntil(
        getLong(context, AppConstants.SHARED_PREFS_PULL_NEXT_CLAIM_MS_KEY),
        getLong(context, AppConstants.SHARED_PREFS_PULL_NEXT_CLAIM_SET_AT_MS_KEY), now
    )

    fun lastClaimMs(context: Context): Long =
        getLong(context, AppConstants.SHARED_PREFS_PULL_LAST_CLAIM_MS_KEY)

    /** How long the server asked to wait, from now. A longer time than allowed is a clock change. */
    fun nextClaimInMs(context: Context): Long {
        val now = System.currentTimeMillis()
        return (nextClaimMs(context, now) - now).takeIf { it in 0..MAX_RETRY_AFTER_MS } ?: 0L
    }

    // The send queue timeline, or this client's own booking when that is
    // later (no send gap, or old chained jobs from before 2.10 that book no slots)
    private fun aheadMs(context: Context, now: Long): Long {
        val booked = storedUntil(
            getLong(context, AppConstants.SHARED_PREFS_PULL_BOOKED_UNTIL_MS_KEY),
            getLong(context, AppConstants.SHARED_PREFS_PULL_BOOKED_SET_AT_MS_KEY), now
        ) - now
        val bookedAhead = if (booked in 0..SendSlotScheduler.MAX_SLOT_AHEAD_MS) booked else 0L
        return maxOf(SendSlotScheduler.queuedAheadMs(context, now), bookedAhead)
    }

    private fun sendGapMs(context: Context): Long =
        SharedPreferenceHelper.getSharedPreferenceInt(
            context, AppConstants.SHARED_PREFS_SMS_SEND_DELAY_SECONDS_KEY,
            AppConstants.DEFAULT_SMS_SEND_DELAY_SECONDS
        ).coerceIn(0, 3600) * 1000L

    private fun claim(context: Context, reason: String, limit: Int) {
        val startedAt = System.currentTimeMillis()
        setLong(context, AppConstants.SHARED_PREFS_PULL_LAST_CLAIM_MS_KEY, startedAt)

        val usedApiKey = apiKey(context)
        val usedDeviceId = deviceId(context)
        val claimId = claimId(context)
        val response = try {
            val call = ApiManager.getApiService().claimMessages(
                usedDeviceId, usedApiKey,
                ClaimMessagesInputDTO(limit, reason, InstallId.get(context), claimId.id.orEmpty())
            )
            call.timeout().timeout(CALL_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            call.execute()
        } catch (e: Exception) {
            // The connection ended while the claim waited: its id and timers must not come back
            if (!RegistrationChecks.isCurrentDevice(usedDeviceId, deviceId(context))) return
            // After a network error the next doorbell, for example network regained, may try at once
            if (e is IOException) setLong(context, AppConstants.SHARED_PREFS_PULL_LAST_CLAIM_MS_KEY, 0L)
            setMore(context, false)
            Log.w(TAG, "Claim ($reason) failed: ${e.message}")
            // Asking again for a reply that cannot be read would hold up every later message
            endClaim(context, claimId, if (e is IOException) ClaimEnd.NO_REPLY else ClaimEnd.HANDLED)
            logFailure(context, reason, if (e is IOException) "network" else e.javaClass.simpleName)
            return
        }
        // A reply for a connection that ended while the claim waited is dropped whole
        if (!RegistrationChecks.isCurrentDevice(usedDeviceId, deviceId(context))) {
            DeviceLog.log(context, "claim_dropped", "$reason: other connection")
            return
        }
        ApiKeyStatus.record(context, response.code(), usedApiKey)

        if (!response.isSuccessful) {
            if (!keepsMore(response.code())) setMore(context, false)
            Log.w(TAG, "Claim ($reason) failed: ${response.code()}")
            logFailure(context, reason, "http ${response.code()}")
            // The server refuses this device or does not know the route. The
            // next heartbeat config decides again; until then the recovery
            // poll is back in charge.
            if (response.code() in PULL_OFF_CODES) {
                DeviceConfig.setPullEnabled(context, false)
                RecoveryPoll.run(context, reason)
            }
            return
        }

        pollFailing = false
        val body = response.body()
        // Stamped after the reply, since the server hands the messages out while answering
        val receivedAt = System.currentTimeMillis()
        val messages = body?.data.orEmpty()
        val aheadBefore = aheadMs(context, receivedAt)
        var enqueued = 0
        var allQueued = true
        for (payload in messages) {
            val smsId = payload.smsId ?: continue
            val message = payload.message ?: continue
            for (recipient in payload.recipients.orEmpty()) {
                try {
                    // Only a queued message takes send time
                    if (SmsSendWorker.enqueue(
                            context, recipient, message, smsId, payload.smsBatchId,
                            payload.simSubscriptionId, payload.simSlotIndex, receivedAt, usedDeviceId,
                            onNotQueued = { allQueued = false }
                        )
                    ) enqueued++
                } catch (e: Exception) {
                    allQueued = false
                    TextbeeUtils.logException(e, "Could not queue a claimed message")
                }
            }
        }

        // Queueing takes time, and a disconnect meanwhile cleared what is written below
        if (!RegistrationChecks.isCurrentDevice(usedDeviceId, deviceId(context))) {
            DeviceLog.log(context, "claim_dropped", "$reason: other connection")
            return
        }
        endClaim(context, claimId, if (allQueued) ClaimEnd.HANDLED else ClaimEnd.NOT_ALL_QUEUED)
        if (enqueued > 0) {
            setLong(
                context, AppConstants.SHARED_PREFS_PULL_BOOKED_UNTIL_MS_KEY,
                receivedAt + aheadBefore + enqueued * maxOf(sendGapMs(context), MIN_SEND_GAP_MS)
            )
            setLong(context, AppConstants.SHARED_PREFS_PULL_BOOKED_SET_AT_MS_KEY, receivedAt)
            holdForSends(context, enqueued)
        }
        setMore(context, body?.more == true)
        val retryAfterMs = ((body?.retryAfterSeconds ?: 0.0) * 1000).toLong().coerceIn(0L, MAX_RETRY_AFTER_MS)
        setLong(context, AppConstants.SHARED_PREFS_PULL_NEXT_CLAIM_MS_KEY, receivedAt + retryAfterMs)
        setLong(context, AppConstants.SHARED_PREFS_PULL_NEXT_CLAIM_SET_AT_MS_KEY, receivedAt)
        if (readsConfig(body?.config)) {
            DeviceConfig.read(context, body?.config)
            NoticeNotifier.maybeNotify(context)
            HeartbeatManager.scheduleIfNetworkChanged(context)
        }

        Log.d(TAG, "Claim ($reason): ${messages.size} messages, $enqueued sends enqueued")
        // An empty claim every minute would push everything else out of the log
        if (reason != POLL || messages.isNotEmpty()) DeviceLog.log(context, "claim", "$reason: ${messages.size} message(s)")
    }

    // Saved before the call, so the same id is used again after the process died
    private fun claimId(context: Context): ClaimId {
        val stored = SharedPreferenceHelper.getSharedPreferenceString(
            context, AppConstants.SHARED_PREFS_PULL_CLAIM_ID_KEY, null
        )
        if (!stored.isNullOrEmpty()) {
            return ClaimId(stored, SharedPreferenceHelper.getSharedPreferenceBoolean(
                context, AppConstants.SHARED_PREFS_PULL_CLAIM_ID_KEPT_KEY, false
            ))
        }
        return ClaimId(UUID.randomUUID().toString()).also { save(context, it) }
    }

    private fun endClaim(context: Context, used: ClaimId, end: ClaimEnd) = save(context, nextClaimId(used, end))

    private fun save(context: Context, claimId: ClaimId) {
        SharedPreferenceHelper.preferences(context).edit()
            .putString(AppConstants.SHARED_PREFS_PULL_CLAIM_ID_KEY, claimId.id)
            .putBoolean(AppConstants.SHARED_PREFS_PULL_CLAIM_ID_KEPT_KEY, claimId.kept)
            .commit()
    }

    private fun logFailure(context: Context, reason: String, detail: String) {
        if (reason == POLL) {
            if (pollFailing) return
            pollFailing = true
        }
        DeviceLog.log(context, "claim_failed", "$reason: $detail")
    }

    // Without push nothing keeps the CPU awake between the sends of a claim, and their timers stop with it
    private fun holdForSends(context: Context, enqueued: Int) {
        if (PushState.delivery(context) != Delivery.POLL) return
        val holdMs = sendHoldMs(enqueued, SendSlotScheduler.queuedAheadMs(context), sendGapMs(context))
        if (holdMs <= 0L) return
        try {
            val lock = sendHold
            if (lock == null) sendHold = acquireWakeLock(context, "textbee:claimed-sends", holdMs)
            else lock.acquire(holdMs)
        } catch (e: Exception) {
            Log.w(TAG, "No wakelock for the sends: ${e.message}")
        }
    }

    /** Nothing more is sent, for example after a disconnect. */
    fun releaseSendHold() = release(sendHold)

    private fun acquireWakeLock(context: Context, tag: String, timeoutMs: Long): PowerManager.WakeLock? = try {
        (context.getSystemService(Context.POWER_SERVICE) as? PowerManager)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, tag)
            ?.apply {
                setReferenceCounted(false)
                acquire(timeoutMs)
            }
    } catch (e: Exception) {
        Log.w(TAG, "No wakelock for the claim: ${e.message}")
        null
    }

    private fun release(wakeLock: PowerManager.WakeLock?) {
        try {
            if (wakeLock?.isHeld == true) wakeLock.release()
        } catch (e: Exception) {
            Log.w(TAG, "Wakelock release failed: ${e.message}")
        }
    }

    private fun deviceId(context: Context): String =
        SharedPreferenceHelper.getSharedPreferenceString(
            context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, ""
        ) ?: ""

    private fun apiKey(context: Context): String =
        SharedPreferenceHelper.getSharedPreferenceString(
            context, AppConstants.SHARED_PREFS_API_KEY_KEY, ""
        ) ?: ""

    private fun getLong(context: Context, key: String): Long =
        SharedPreferenceHelper.getSharedPreferenceLong(context, key, 0L)

    private fun setLong(context: Context, key: String, value: Long) =
        SharedPreferenceHelper.setSharedPreferenceLong(context, key, value)

    private fun setMore(context: Context, more: Boolean) =
        SharedPreferenceHelper.setSharedPreferenceBoolean(
            context, AppConstants.SHARED_PREFS_PULL_MORE_KEY, more
        )
}
