package com.vernu.sms.helpers

import android.app.Activity
import android.content.Context

// This build is not on a store, so it has no rating card
object StoreReview {
    const val AVAILABLE = false

    suspend fun prepare(context: Context): (suspend (Activity) -> Unit)? = null
}
