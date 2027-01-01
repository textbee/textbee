package com.vernu.sms.ui.onboarding.screens

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BatteryFull
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.vernu.sms.helpers.BatterySettings
import com.vernu.sms.helpers.SmsPermissionHelp
import com.vernu.sms.ui.components.rememberDeliveryInputs

/** Shown while Android can pause the app. The phone is registered already, so every way out is fine. */
@Composable
fun BatteryStepScreen(onContinue: () -> Unit) {
    val context = LocalContext.current
    // Read again when the user comes back from the settings
    val done = rememberDeliveryInputs().ignoringBatteryOptimizations == true

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .verticalScroll(rememberScrollState())
                .padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Box(
                modifier = Modifier
                    .size(96.dp)
                    .background(
                        if (done) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant,
                        CircleShape
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = if (done) Icons.Default.Check else Icons.Default.BatteryFull,
                    contentDescription = null,
                    modifier = Modifier.size(48.dp),
                    tint = if (done) Color.White else MaterialTheme.colorScheme.primary
                )
            }

            Spacer(modifier = Modifier.height(32.dp))

            Text(
                text = if (done) "Battery usage is Unrestricted" else "Keep textbee running",
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
            )

            if (!done) {
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = "Android can pause apps to save battery, and messages then arrive late. Set battery usage to Unrestricted.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
                Spacer(modifier = Modifier.height(24.dp))
                StepsCard(BatterySettings.steps(Build.MANUFACTURER ?: "", Build.VERSION.SDK_INT))
            }

            Spacer(modifier = Modifier.height(32.dp))

            Button(
                onClick = { if (done) onContinue() else SmsPermissionHelp.openBatterySettings(context) },
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 52.dp)
            ) {
                Text(if (done) "Continue" else "Open battery settings", style = MaterialTheme.typography.labelLarge)
            }

            if (!done) {
                Spacer(modifier = Modifier.height(8.dp))
                TextButton(onClick = onContinue) { Text("Not now") }
            }
        }
    }
}

@Composable
private fun StepsCard(steps: List<String>) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            steps.forEachIndexed { index, step ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "${index + 1}.",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(text = step, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                }
            }
        }
    }
}
