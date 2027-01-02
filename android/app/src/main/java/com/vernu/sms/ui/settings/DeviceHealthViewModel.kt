package com.vernu.sms.ui.settings

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.PowerManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.vernu.sms.AppConstants
import com.vernu.sms.TextbeeUtils
import com.vernu.sms.helpers.ApiKeyStatus
import com.vernu.sms.helpers.BatteryRecheck
import com.vernu.sms.helpers.DeviceConfig
import com.vernu.sms.helpers.DeviceHealth
import com.vernu.sms.helpers.DeviceHealthRows
import com.vernu.sms.helpers.HealthInputs
import com.vernu.sms.helpers.HealthRow
import com.vernu.sms.helpers.HeartbeatHelper
import com.vernu.sms.helpers.HeartbeatManager
import com.vernu.sms.helpers.Notices
import com.vernu.sms.helpers.PushState
import com.vernu.sms.helpers.PushToken
import com.vernu.sms.helpers.SharedPreferenceHelper
import com.vernu.sms.services.KeepAlive
import com.vernu.sms.ui.components.DELIVERY_KEYS
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Result of the manual heartbeat button, shown on the button itself. */
enum class HeartbeatSend { IDLE, SENDING, SENT, FAILED }

class DeviceHealthViewModel(app: Application) : AndroidViewModel(app) {
    private val context get() = getApplication<Application>().applicationContext

    private val _rows = MutableStateFlow<List<HealthRow>>(emptyList())
    val rows: StateFlow<List<HealthRow>> = _rows.asStateFlow()

    private val _heartbeatSend = MutableStateFlow(HeartbeatSend.IDLE)
    val heartbeatSend: StateFlow<HeartbeatSend> = _heartbeatSend.asStateFlow()

    // A heartbeat can change the delivery while the screen is open.
    // Held here because SharedPreferences keeps only a weak reference.
    private val deliveryListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key in DELIVERY_KEYS) {
            refresh()
            if (key == AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY) refreshOnceStarted()
        }
    }

    init {
        refresh()
        SharedPreferenceHelper.preferences(context).registerOnSharedPreferenceChangeListener(deliveryListener)
        viewModelScope.launch { BatteryRecheck.lateChanges.collect { refresh() } }
    }

    override fun onCleared() {
        SharedPreferenceHelper.preferences(context).unregisterOnSharedPreferenceChangeListener(deliveryListener)
    }

    fun refresh() {
        _rows.value = DeviceHealthRows.build(collect(context))
    }

    /** The user may come back from a settings screen. */
    fun resumed() {
        PushState.appResumed(context)
        refresh()
        if (DeviceConfig.pollIntervalSeconds(context) > 0 && !KeepAlive.isRunning) refreshOnceStarted()
    }

    /** Sends one heartbeat off the main thread. The helper stores the new timestamp. */
    fun sendHeartbeatNow() {
        if (_heartbeatSend.value == HeartbeatSend.SENDING) return
        _heartbeatSend.value = HeartbeatSend.SENDING
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                try {
                    val deviceId = SharedPreferenceHelper.getSharedPreferenceString(
                        context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, ""
                    ) ?: ""
                    val apiKey = SharedPreferenceHelper.getSharedPreferenceString(
                        context, AppConstants.SHARED_PREFS_API_KEY_KEY, ""
                    ) ?: ""
                    // The answer can change which networks the background jobs may use
                    HeartbeatHelper.sendHeartbeat(context, deviceId, apiKey)
                        .also { sent -> if (sent) HeartbeatManager.scheduleIfNetworkChanged(context) }
                } catch (e: Exception) {
                    TextbeeUtils.logException(e, "Manual heartbeat failed")
                    false
                }
            }
            _heartbeatSend.value = if (ok) HeartbeatSend.SENT else HeartbeatSend.FAILED
            refresh()
        }
    }

    fun setStickyNotification(enabled: Boolean) {
        PushState.stickyTouched(context)
        SharedPreferenceHelper.setSharedPreferenceBoolean(
            context, AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY, enabled
        )
        try {
            if (enabled) KeepAlive.start(context)
            else KeepAlive.stop(context)
        } catch (e: Exception) {
            TextbeeUtils.logException(e, "Sticky notification toggle from health screen failed")
        }
        HeartbeatManager.triggerHeartbeat(context)
        refresh()
        if (enabled) refreshOnceStarted()
    }

    // The service needs a moment to start
    private fun refreshOnceStarted() {
        viewModelScope.launch {
            delay(1_000)
            refresh()
        }
    }

    companion object {
        fun collect(context: Context): HealthInputs {
            val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            return HealthInputs(
                snapshot = DeviceHealth.evaluate(context),
                ignoringBatteryOptimizations = BatteryRecheck.ignoringOptimizations(context),
                powerSaveMode = power?.isPowerSaveMode ?: false,
                deviceIdleMode = power?.isDeviceIdleMode ?: false,
                sendDelaySeconds = SharedPreferenceHelper.getSharedPreferenceInt(
                    context, AppConstants.SHARED_PREFS_SMS_SEND_DELAY_SECONDS_KEY,
                    AppConstants.DEFAULT_SMS_SEND_DELAY_SECONDS
                ),
                lastHeartbeatMs = SharedPreferenceHelper.getSharedPreferenceString(
                    context, AppConstants.SHARED_PREFS_LAST_HEARTBEAT_MS_KEY, ""
                )?.toLongOrNull(),
                nowMs = System.currentTimeMillis(),
                manufacturer = Build.MANUFACTURER ?: "",
                gatewayEnabled = SharedPreferenceHelper.getSharedPreferenceBoolean(
                    context, AppConstants.SHARED_PREFS_GATEWAY_ENABLED_KEY, false
                ),
                sdkInt = Build.VERSION.SDK_INT,
                periodMinutes = DeviceHealthRows.healthPeriodMinutes(
                    HeartbeatManager.appliedPeriodMinutes(context),
                    DeviceConfig.periodicJobMinutes(context)
                ),
                receiveSmsEnabled = SharedPreferenceHelper.getSharedPreferenceBoolean(
                    context, AppConstants.SHARED_PREFS_RECEIVE_SMS_ENABLED_KEY, false
                ),
                apiKeyRejectedAtMs = ApiKeyStatus.rejectedAt(context),
                stickyAvailable = KeepAlive.AVAILABLE,
                stickyRunning = KeepAlive.isRunning,
                pushInBuild = PushToken.AVAILABLE,
                delivery = PushState.delivery(context),
                noPush = PushState.noPush(context),
                // A notice from before the last connect says nothing about this connection
                otherInstall = DeviceConfig.deliveryMode(context) != null && Notices.saysOtherInstall(context),
                pullEnabled = DeviceConfig.pullEnabled(context),
                pollIntervalSeconds = DeviceConfig.claimIntervalSeconds(context),
                batteryPromptEnabled = DeviceConfig.batteryPromptEnabled(context),
                batteryNoticeClosed = Notices.BATTERY_USAGE_ID in Notices.closedIds(context),
            )
        }

        fun issueCount(context: Context): Int =
            DeviceHealthRows.issueCount(DeviceHealthRows.build(collect(context)))
    }
}
