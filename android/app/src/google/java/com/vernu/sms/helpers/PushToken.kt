package com.vernu.sms.helpers

import android.content.Context
import android.util.Log
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import com.vernu.sms.AppConstants
import com.vernu.sms.TextbeeUtils
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// The push token. Every call is safe on a phone without Google Play services: it fails the task.
object PushToken {
    private const val TAG = "PushToken"

    // This build can get push messages
    const val AVAILABLE = true

    // Google Play services can hang; a setup screen must not wait for ever
    private const val REQUEST_LIMIT_MS = 30_000L

    private var resetting: Task<String>? = null

    /** The token for a registration, or null when there is none. [onDone] runs on the main thread. */
    fun get(context: Context, onDone: (String?) -> Unit) {
        fetch(context).addOnCompleteListener { task -> onDone(if (task.isSuccessful) task.result else null) }
    }

    /** Deletes the token after a disconnect. Until it succeeds, the next registration deletes it first. */
    fun delete(context: Context) {
        val app = context.applicationContext
        FirebaseMessaging.getInstance().deleteToken()
            .addOnSuccessListener { resetDone(app) }
            .addOnFailureListener { Log.w(TAG, "Push token not deleted: ${it.message}") }
    }

    // Deletes the token of a disconnect first, so a dead token is never stored
    private fun fetch(context: Context): Task<String> {
        val app = context.applicationContext
        return ask(app) { messaging ->
            if (!SharedPreferenceHelper.getSharedPreferenceBoolean(app, AppConstants.SHARED_PREFS_FCM_TOKEN_RESET_PENDING_KEY, false)) {
                messaging.token
            } else {
                reset(app, messaging)
            }
        }
    }

    // One at a time, or a second delete would remove the token the first one just fetched
    @Synchronized
    private fun reset(app: Context, messaging: FirebaseMessaging): Task<String> {
        resetting?.takeIf { !it.isComplete }?.let { return it }
        // A failed delete keeps the flag and still returns the current token
        val task: Task<String> = messaging.deleteToken().continueWithTask { delete ->
            if (delete.isSuccessful) resetDone(app)
            messaging.token
        }
        resetting = task
        return task
    }

    private fun ask(context: Context, request: (FirebaseMessaging) -> Task<String>): Task<String> {
        val status = playServicesStatus(context)
        if (PushFacts.blocksPush(status)) return Tasks.forException(IOException("PLAY_SERVICES_STATUS_$status"))
        return try {
            request(FirebaseMessaging.getInstance())
        } catch (e: Exception) {
            Tasks.forException(e)
        }
    }

    /** The facts for a setup screen, with or without a token. A Cancel stops the wait at once. */
    suspend fun request(context: Context): PushFacts {
        val status = playServicesStatus(context)
        return try {
            val token = withTimeoutOrNull(REQUEST_LIMIT_MS) {
                suspendCancellableCoroutine<String> { cont ->
                    fetch(context)
                        .addOnSuccessListener { token -> if (cont.isActive) cont.resume(token) }
                        .addOnFailureListener { e -> if (cont.isActive) cont.resumeWithException(e) }
                }
            }
            PushFacts(token, if (token == null) PushFacts.NO_ANSWER else null, status)
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            TextbeeUtils.logException(e, "Push token request failed")
            PushFacts(null, PushFacts.errorName(e), status)
        }
    }

    /** The facts for a heartbeat, which never deletes a token. Blocks for up to [seconds], so never on the main thread. */
    fun readBlocking(context: Context, seconds: Long): PushFacts {
        val status = playServicesStatus(context)
        return try {
            PushFacts(Tasks.await(ask(context) { it.token }, seconds, TimeUnit.SECONDS), null, status)
        } catch (e: Exception) {
            PushFacts(null, PushFacts.errorName(e), status)
        }
    }

    /** The raw value from Android, or null when it cannot be read. */
    fun playServicesStatus(context: Context): Int? = try {
        GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
    } catch (e: Exception) {
        null
    }

    private fun resetDone(context: Context) =
        SharedPreferenceHelper.clearSharedPreference(context, AppConstants.SHARED_PREFS_FCM_TOKEN_RESET_PENDING_KEY)
}
