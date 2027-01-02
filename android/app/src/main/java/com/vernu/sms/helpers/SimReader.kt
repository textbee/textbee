package com.vernu.sms.helpers

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import com.vernu.sms.TextbeeUtils
import com.vernu.sms.dtos.SimInfoDTO

/** Reads the SIMs for the home screen. Needs no permission beyond phone access, and never throws. */
object SimReader {
    fun read(context: Context): SimReading {
        val permission = ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) ==
            PackageManager.PERMISSION_GRANTED
        if (!permission) return SimReading(permission = false)
        return SimReading(
            telephony = context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY),
            airplaneMode = runCatching {
                Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) != 0
            }.getOrDefault(false),
            sims = runCatching { TextbeeUtils.collectSimInfo(context).map { toRead(context, it) } }.getOrDefault(emptyList()),
            slotStates = slotStates(context),
        )
    }

    private fun toRead(context: Context, sim: SimInfoDTO) = SimRead(
        subscriptionId = sim.subscriptionId,
        slot = sim.simSlotIndex,
        carrierName = sim.carrierName,
        displayName = sim.displayName,
        countryIso = sim.countryIso,
        simState = sim.simState.takeIf { stateBelongsTo(sim.subscriptionId) },
        serviceState = sim.serviceState,
        signalLevel = sim.signalLevel,
        roaming = sim.isRoaming,
        esim = isEsim(context, sim.subscriptionId),
    )

    // Android 7 gives the state of the default SIM for every SIM
    private fun stateBelongsTo(subscriptionId: Int): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ||
            runCatching { SubscriptionManager.getDefaultSubscriptionId() == subscriptionId }.getOrDefault(false)

    // SimInfoDTO.subscriptionType tells local from remote SIMs, which is not this question
    private fun isEsim(context: Context, subscriptionId: Int): Boolean? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return null
        return runCatching {
            val manager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
            manager?.getActiveSubscriptionInfo(subscriptionId)?.isEmbedded
        }.getOrNull()
    }

    private fun slotStates(context: Context): List<String?> = runCatching {
        val telephony = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
            ?: return emptyList()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            // One state for the whole phone: good enough only to say there is no card
            return listOf(stateName(telephony.simState).takeIf { it == "ABSENT" })
        }
        @Suppress("DEPRECATION")
        val slots = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) telephony.activeModemCount else telephony.phoneCount
        List(slots) { slot -> runCatching { stateName(telephony.getSimState(slot)) }.getOrNull() }
    }.getOrDefault(emptyList())

    private fun stateName(state: Int): String = TextbeeUtils.simStateName(state)
}
