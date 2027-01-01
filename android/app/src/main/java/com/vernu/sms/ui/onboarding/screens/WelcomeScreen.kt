package com.vernu.sms.ui.onboarding.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.vernu.sms.R
import com.vernu.sms.helpers.ChannelLinks
import com.vernu.sms.helpers.Links
import com.vernu.sms.helpers.OldApp
import com.vernu.sms.ui.components.AppOutlinedButton
import com.vernu.sms.ui.components.rememberOldAppFound

@Composable
fun WelcomeScreen(
    onGetStarted: () -> Unit,
    onHaveDeviceId: () -> Unit
) {
    val context = LocalContext.current
    val oldAppFound = rememberOldAppFound()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .safeDrawingPadding()
            // The old app notice makes the screen taller than small phones
            .verticalScroll(rememberScrollState())
            .padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Box(
            modifier = Modifier
                .size(96.dp)
                .background(MaterialTheme.colorScheme.primaryContainer, CircleShape),
            contentAlignment = Alignment.Center
        ) {
            Image(
                painter = painterResource(id = R.drawable.ic_app_logo),
                contentDescription = null,
                modifier = Modifier.size(60.dp)
            )
        }

        Spacer(modifier = Modifier.height(32.dp))

        Text(
            text = "textbee",
            style = MaterialTheme.typography.headlineLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.primary
        )

        Spacer(modifier = Modifier.height(12.dp))

        Text(
            text = "Turn your Android into a\nprogrammatic SMS gateway",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )

        Spacer(modifier = Modifier.height(24.dp))

        if (oldAppFound) {
            // In place of the general steps, since this user has an account already
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = OldApp.MOVE_TITLE,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onPrimaryContainer
                    )
                    Steps(OldApp.MOVE_STEPS, MaterialTheme.colorScheme.onPrimaryContainer, MaterialTheme.colorScheme.onPrimaryContainer)
                    Text(
                        text = OldApp.MOVE_KEEPS,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onPrimaryContainer
                    )
                }
            }
        } else {
            Steps(
                listOf(
                    "Sign in or create an account",
                    "Connect this phone as your SMS gateway",
                    "Send SMS via API from any app or automation"
                ),
                MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

        Spacer(modifier = Modifier.height(32.dp))

        Button(
            onClick = onGetStarted,
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
        ) {
            Text("Get Started", style = MaterialTheme.typography.labelLarge)
        }

        Spacer(modifier = Modifier.height(12.dp))

        AppOutlinedButton(
            onClick = onHaveDeviceId,
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
        ) {
            Text("Reconnect a device", style = MaterialTheme.typography.labelLarge)
        }

        ChannelLinks.register?.let { url ->
            Spacer(modifier = Modifier.height(16.dp))

            TextButton(
                onClick = {
                    Links.open(context, url)
                }
            ) {
                Text(
                    text = "Don't have an account? Sign up free",
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }

        ChannelLinks.home?.let { url ->
            Spacer(modifier = Modifier.height(8.dp))

            TextButton(
                onClick = {
                    Links.open(context, url)
                }
            ) {
                Text(
                    text = "textbee.dev",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
private fun Steps(steps: List<String>, color: Color, numberColor: Color = MaterialTheme.colorScheme.primary) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        steps.forEachIndexed { i, step ->
            Row(
                verticalAlignment = Alignment.Top,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = "${i + 1}.",
                    style = MaterialTheme.typography.bodySmall,
                    color = numberColor,
                    fontWeight = FontWeight.Bold,
                    // Grows with a large font
                    modifier = Modifier.widthIn(min = 20.dp).padding(end = 4.dp)
                )
                Text(text = step, style = MaterialTheme.typography.bodySmall, color = color)
            }
        }
    }
}
