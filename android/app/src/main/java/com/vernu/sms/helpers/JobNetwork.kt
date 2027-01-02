package com.vernu.sms.helpers

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.NetworkType

// The network a job waits for. CONNECTED means a network that Android checked with a Google address.
// Where that address is blocked such a job never runs, so a phone without push takes any network
// with internet.
object JobNetwork {
    // Set in the input of an upload job that can run without any network
    const val KEY_NO_NETWORK_WAIT = "no_network_wait"

    // noPush counts too: the server can keep an old token and answer push on a phone that gets none
    fun needsChecked(delivery: Delivery, noPush: Boolean): Boolean = delivery == Delivery.PUSH && !noPush

    fun needsChecked(context: Context): Boolean = needsChecked(PushState.delivery(context), PushState.noPush(context))

    // WorkManager cannot wait for an unchecked network below Android 9, so there the job just runs
    fun runsWithoutNetwork(needsChecked: Boolean, sdkInt: Int): Boolean = !needsChecked && sdkInt < Build.VERSION_CODES.P

    fun runsWithoutNetwork(context: Context): Boolean = runsWithoutNetwork(needsChecked(context), Build.VERSION.SDK_INT)

    fun constraints(context: Context, needsChecked: Boolean = needsChecked(context)): Constraints {
        val builder = Constraints.Builder()
        if (needsChecked) return builder.setRequiredNetworkType(NetworkType.CONNECTED).build()
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            // Set by default, and would leave out a phone that is online through a VPN
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .build()
        return builder.setRequiredNetworkRequest(request, NetworkType.NOT_REQUIRED).build()
    }

    // Even pauses for a job that cannot wait for the network, so it is not hours late when one returns
    fun uploadBackoff(context: Context): BackoffPolicy =
        if (runsWithoutNetwork(context)) BackoffPolicy.LINEAR else BackoffPolicy.EXPONENTIAL

    /** No network with internet, by the same rule the jobs wait for. */
    fun isOffline(context: Context): Boolean {
        val manager = context.getSystemService(ConnectivityManager::class.java) ?: return false
        return try {
            manager.getNetworkCapabilities(manager.activeNetwork)
                ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) != true
        } catch (e: SecurityException) {
            false
        }
    }
}
