package com.vernu.sms.services

import android.content.Context

// This build has no sticky notification service
object KeepAlive {
    const val AVAILABLE = false
    const val isRunning = false

    fun start(context: Context) {}

    fun stop(context: Context) {}

    fun restartForPolling(context: Context) {}
}
