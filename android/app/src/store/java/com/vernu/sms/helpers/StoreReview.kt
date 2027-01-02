package com.vernu.sms.helpers

import android.app.Activity
import android.content.Context
import com.google.android.gms.tasks.Task
import com.google.android.play.core.review.ReviewManagerFactory
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

// Google's own rating card. Google decides if it appears and never says so.
object StoreReview {
    const val AVAILABLE = true

    /** Null when Google Play cannot show the card on this phone. */
    suspend fun prepare(context: Context): (suspend (Activity) -> Unit)? {
        val manager = ReviewManagerFactory.create(context)
        val info = manager.requestReviewFlow().resultOrNull() ?: return null
        return { activity -> manager.launchReviewFlow(activity, info).resultOrNull() }
    }

    private suspend fun <T> Task<T>.resultOrNull(): T? = suspendCancellableCoroutine { waiting ->
        addOnCompleteListener { task ->
            if (waiting.isActive) waiting.resume(if (task.isSuccessful) task.result else null)
        }
    }
}
