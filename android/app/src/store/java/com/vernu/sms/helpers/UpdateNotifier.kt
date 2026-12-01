package com.vernu.sms.helpers

import android.content.Context

// This build does not check for newer releases
object UpdateNotifier {
    fun downloadUrl(): String? = null

    fun maybeNotify(context: Context) {}
}
