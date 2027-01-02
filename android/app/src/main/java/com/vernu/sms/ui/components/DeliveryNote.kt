package com.vernu.sms.ui.components

import android.content.SharedPreferences
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.vernu.sms.AppConstants
import com.vernu.sms.helpers.BatteryRecheck
import com.vernu.sms.helpers.DeviceHealthRows
import com.vernu.sms.helpers.HealthInputs
import com.vernu.sms.helpers.SharedPreferenceHelper
import com.vernu.sms.helpers.SmsPermissionHelp
import com.vernu.sms.ui.settings.DeviceHealthViewModel

// Every stored value behind the delivery texts
internal val DELIVERY_KEYS = setOf(
    AppConstants.SHARED_PREFS_CONFIG_DELIVERY_MODE_KEY,
    AppConstants.SHARED_PREFS_CONFIG_POLL_INTERVAL_SECONDS_KEY,
    AppConstants.SHARED_PREFS_CONFIG_CLAIM_MIN_GAP_SECONDS_KEY,
    AppConstants.SHARED_PREFS_CONFIG_NOTICE_KEY,
    AppConstants.SHARED_PREFS_CONFIG_PULL_KEY,
    AppConstants.SHARED_PREFS_CONFIG_PERIODIC_JOB_MINUTES_KEY,
    AppConstants.SHARED_PREFS_APPLIED_PERIOD_MINUTES_KEY,
    AppConstants.SHARED_PREFS_NO_PUSH_KEY,
    AppConstants.SHARED_PREFS_LATE_BANNER_CLOSED_KEY,
    AppConstants.SHARED_PREFS_CONFIG_BATTERY_PROMPT_KEY,
    AppConstants.SHARED_PREFS_NOTICE_CLOSED_IDS_KEY,
    AppConstants.SHARED_PREFS_API_KEY_REJECTED_AT_KEY,
    AppConstants.SHARED_PREFS_GATEWAY_ENABLED_KEY,
    AppConstants.SHARED_PREFS_RECEIVE_SMS_ENABLED_KEY,
    AppConstants.SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY,
)

// The first answer of the server often arrives while a setup screen is open
@Composable
fun rememberDeliveryInputs(): HealthInputs {
    val context = LocalContext.current
    var inputs by remember { mutableStateOf(DeviceHealthViewModel.collect(context)) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key in DELIVERY_KEYS) inputs = DeviceHealthViewModel.collect(context)
        }
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) inputs = DeviceHealthViewModel.collect(context)
        }
        val prefs = SharedPreferenceHelper.preferences(context)
        prefs.registerOnSharedPreferenceChangeListener(listener)
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            prefs.unregisterOnSharedPreferenceChangeListener(listener)
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }
    LaunchedEffect(Unit) {
        BatteryRecheck.lateChanges.collect { inputs = DeviceHealthViewModel.collect(context) }
    }
    return inputs
}

/**
 * How a phone without push gets its messages. Shows nothing on a phone with push.
 * [askForBattery]: false when the battery step of setup asked already.
 */
@Composable
fun DeliveryNote(inputs: HealthInputs, askForBattery: Boolean = true) {
    val note = DeviceHealthRows.setupNote(inputs) ?: return
    val context = LocalContext.current
    Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(modifier = Modifier.height(16.dp))
        NoteText(note)
        if (askForBattery && DeviceHealthRows.asksForBattery(inputs)) {
            Spacer(modifier = Modifier.height(12.dp))
            NoteText("Android checks less often while the phone sleeps. Set battery usage to Unrestricted.")
            Spacer(modifier = Modifier.height(8.dp))
            AppOutlinedButton(onClick = { SmsPermissionHelp.openBatterySettings(context) }) { Text("Open battery settings") }
        }
    }
}

@Composable
private fun NoteText(text: String) = Text(
    text = text,
    style = MaterialTheme.typography.bodyMedium,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
    textAlign = TextAlign.Center
)
