package com.vernu.sms.services

import android.content.Context

// This build has no sticky notification service
object KeepAlive {
    const val AVAILABLE = false

    fun start(context: Context) {}

    fun stop(context: Context) {}

    fun restartForPolling(context: Context) {}
}
