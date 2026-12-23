package com.vernu.sms.helpers

import android.content.Context
import android.net.ConnectivityManager
import androidx.work.Constraints
import androidx.work.NetworkType

// The network a job waits for. CONNECTED means a network that Android checked with a Google address.
// Where that address is blocked such a job never runs, so a phone without push does not wait for it.
object JobNetwork {
    fun typeFor(delivery: Delivery): NetworkType =
        if (delivery == Delivery.PUSH) NetworkType.CONNECTED else NetworkType.NOT_REQUIRED

    fun constraints(context: Context): Constraints =
        Constraints.Builder().setRequiredNetworkType(typeFor(PushState.delivery(context))).build()

    // A job that did not wait for a network can run without one. Such a run is no failed attempt.
    fun ranOffline(context: Context): Boolean {
        if (PushState.delivery(context) == Delivery.PUSH) return false
        val manager = context.getSystemService(ConnectivityManager::class.java) ?: return false
        return try {
            manager.activeNetwork == null
        } catch (e: SecurityException) {
            false
        }
    }
}
