package com.vernu.sms.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import com.vernu.sms.helpers.DeviceHealthRows
import com.vernu.sms.helpers.HealthInputs
import com.vernu.sms.helpers.OldApp

/** True while the old app is on this phone. Read again on each return, so it ends once the old app is removed. */
@Composable
fun rememberOldAppFound(): Boolean {
    val context = LocalContext.current
    var found by remember { mutableStateOf(OldApp.isInstalled(context)) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) found = OldApp.isInstalled(context)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    return found
}

/** What to do with the old app after a sign-in. Shows nothing when it is not on this phone. */
@Composable
fun OldAppStep(afterSignIn: OldApp.Step, deviceId: String?, inputs: HealthInputs) {
    val step = OldApp.shownStep(afterSignIn, rememberOldAppFound(), DeviceHealthRows.canReplaceOldApp(inputs), deviceId)
    if (step == OldApp.Step.NONE) return
    val context = LocalContext.current
    Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(modifier = Modifier.height(16.dp))
        Text(
            text = if (step == OldApp.Step.KEEP) OldApp.KEEP else OldApp.removeHint(deviceId.orEmpty()),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
        if (step == OldApp.Step.REMOVE) {
            Spacer(modifier = Modifier.height(8.dp))
            AppOutlinedButton(onClick = { OldApp.openAppInfo(context) }) { Text(OldApp.REMOVE) }
        }
    }
}
