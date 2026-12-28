package com.vernu.sms.ui.onboarding.screens

import android.os.SystemClock
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.repeatOnLifecycle
import com.vernu.sms.BuildConfig
import com.vernu.sms.helpers.BrowserTab
import com.vernu.sms.helpers.DeviceHealthRows
import com.vernu.sms.helpers.DeviceLink
import com.vernu.sms.ui.components.DeliveryNote
import com.vernu.sms.ui.components.OldAppStep
import com.vernu.sms.ui.components.rememberDeliveryInputs
import com.vernu.sms.ui.onboarding.SignInPhase
import com.vernu.sms.ui.onboarding.SignInState
import com.vernu.sms.ui.onboarding.SignInViewModel
import com.vernu.sms.ui.onboarding.TRY_AGAIN
import com.vernu.sms.ui.theme.Orange600
import com.vernu.sms.ui.theme.StatusColors
import kotlinx.coroutines.delay

// How long the copy button says that the code is copied
private const val COPIED_SHOWN_MS = 2_000L

@Composable
fun SignInScreen(
    viewModel: SignInViewModel,
    // Called when no sign-in is in progress: after Cancel, when sign-in cannot be used, or when the
    // screen was restored after Android stopped the app. The flag is true in the last case.
    onLeave: (startedWithoutSignIn: Boolean) -> Unit,
    onContinue: (deviceId: String, deviceName: String) -> Unit
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current

    // Asks the server only while this screen can be seen
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> viewModel.setVisible(true)
                Lifecycle.Event.ON_STOP -> viewModel.setVisible(false)
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            viewModel.setVisible(false)
        }
    }

    // A user who types the code on a computer does not come back to a dark phone
    val view = LocalView.current
    val waiting = state.phase == SignInPhase.WAITING
    DisposableEffect(waiting) {
        view.keepScreenOn = waiting
        onDispose { view.keepScreenOn = false }
    }

    // Opened on this phone, so the page can send the user back here after approval
    val openLink = { url: String ->
        viewModel.onBrowserResult(BrowserTab.open(context, DeviceLink.appLink(url, BuildConfig.APPLICATION_ID)))
    }
    LaunchedEffect(Unit) {
        viewModel.openBrowser.collect { url -> openLink(url) }
    }

    // A normal start always comes with a sign-in in progress
    val startedWithoutSignIn = remember { state.phase == SignInPhase.IDLE && state.keyFallback == null }
    LaunchedEffect(state.phase) {
        if (state.phase == SignInPhase.IDLE) onLeave(startedWithoutSignIn)
    }
    val onCancel = { viewModel.cancel() }

    val continueOn = {
        onContinue(state.deviceId.orEmpty(), state.deviceName.orEmpty())
    }
    BackHandler {
        when (state.phase) {
            SignInPhase.DONE -> continueOn()
            SignInPhase.FINISHING -> Unit
            else -> onCancel()
        }
    }

    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .verticalScroll(rememberScrollState())
                .padding(24.dp)
        ) {
            when (state.phase) {
                SignInPhase.IDLE, SignInPhase.CREATING -> Busy(null)
                SignInPhase.FINISHING -> Busy("Connecting your device…")
                SignInPhase.WAITING -> Waiting(
                    state = state,
                    onOpenBrowser = {
                        state.linkUrl?.let { openLink(it) }
                    },
                    onCancel = onCancel
                )
                SignInPhase.DONE -> Done(
                    state = state,
                    // Without them the last setup screen shows the notes
                    showNotes = viewModel.addingApiKey,
                    onContinue = continueOn
                )
                SignInPhase.FINISH_FAILED -> Problem(
                    message = state.message,
                    actionLabel = TRY_AGAIN,
                    onAction = { viewModel.finish() },
                    onCancel = onCancel
                )
                SignInPhase.ENDED -> Problem(
                    message = state.message,
                    actionLabel = state.actionLabel,
                    onAction = { viewModel.start() },
                    onCancel = onCancel
                )
            }
        }
    }
}

@Composable
private fun Busy(text: String?) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 160.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
        text?.let {
            Spacer(modifier = Modifier.height(16.dp))
            Text(text = it, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun Waiting(state: SignInState, onOpenBrowser: () -> Unit, onCancel: () -> Unit) {
    val clipboard = LocalClipboardManager.current

    Text(
        text = "Enter this code in your browser",
        style = MaterialTheme.typography.headlineMedium
    )
    Spacer(modifier = Modifier.height(24.dp))

    CodeBox(state)
    Spacer(modifier = Modifier.height(16.dp))

    if (state.linkUrl != null) {
        ChoiceCard(heading = "On this phone") {
            Button(onClick = onOpenBrowser, modifier = Modifier.fillMaxWidth()) {
                Text(if (state.browserOpened) "Open browser again" else "Continue on this phone")
            }
            if (state.noBrowser) {
                Spacer(modifier = Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "No browser found on this phone. On a computer, go to ${state.manualUrl} and enter this code.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(onClick = { clipboard.setText(AnnotatedString(state.manualUrl)) }) {
                        Icon(Icons.Default.ContentCopy, contentDescription = "Copy", modifier = Modifier.size(18.dp))
                    }
                }
            }
        }
        Spacer(modifier = Modifier.height(12.dp))
    }

    ChoiceCard(heading = "On a computer") {
        Text(
            text = "Open ${state.manualUrl} and enter the code.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }

    Spacer(modifier = Modifier.height(24.dp))
    TextButton(onClick = onCancel, modifier = Modifier.fillMaxWidth()) {
        Text("Cancel")
    }
}

// The code with its state: waiting, the time left and a bar that runs down with it.
// The time is only shown; the server decides when the code expires.
@Composable
private fun CodeBox(state: SignInState) {
    val colors = MaterialTheme.colorScheme
    val endsAt = state.codeEndsAtElapsedMs
    var nowMs by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    if (endsAt != null) {
        LaunchedEffect(endsAt, lifecycle) {
            // Ticks only while the screen can be seen, and wakes when the shown second changes
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    nowMs = SystemClock.elapsedRealtime()
                    delay(DeviceLink.nextTickMs(endsAt - nowMs) ?: break)
                }
            }
        }
    }
    // At 0 the time and the bar go away; the server's answer then ends the sign-in
    val seconds = endsAt?.let { DeviceLink.countdownSeconds(it, nowMs) }?.takeIf { it > 0 }
    // Amber500 is too light for text on a light background
    val warning = if (colors.background.luminance() > 0.5f) Orange600 else StatusColors.warning
    val shape = RoundedCornerShape(16.dp)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .border(1.dp, colors.outline, shape)
    ) {
        // The code reads left to right in every language
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Text(
                text = state.displayCode,
                style = MaterialTheme.typography.displaySmall,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                letterSpacing = 4.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 16.dp, top = 20.dp, end = 16.dp)
            )
        }
        CopyCodeButton(
            code = state.displayCode,
            modifier = Modifier
                .align(Alignment.CenterHorizontally)
                .padding(vertical = 4.dp)
        )
        HorizontalDivider(color = colors.outline)
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            PulseDot()
            Spacer(modifier = Modifier.width(12.dp))
            Text(
                text = "Waiting for your approval",
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f)
            )
            if (seconds != null) {
                Spacer(modifier = Modifier.width(12.dp))
                Text(
                    text = DeviceLink.timeLeftText(seconds),
                    style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
                    color = if (DeviceLink.isTimeShort(seconds)) warning else colors.onSurfaceVariant,
                    modifier = Modifier.semantics { contentDescription = DeviceLink.timeLeftDescription(seconds) }
                )
            }
        }
        if (endsAt != null && seconds != null) {
            val fraction = DeviceLink.timeLeftFraction(endsAt - nowMs, state.codeTotalMs)
            // The time text says the same, so screen readers skip the bar
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(3.dp)
                    .background(colors.surfaceVariant)
                    .clearAndSetSemantics {}
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(fraction)
                        .fillMaxHeight()
                        .background(colors.primary)
                )
            }
        }
    }
}

// For a browser on this phone that asks for the code. The button says when it is copied.
@Composable
private fun CopyCodeButton(code: String, modifier: Modifier = Modifier) {
    val clipboard = LocalClipboardManager.current
    // Counts the taps, so a second tap starts the time again
    var taps by remember(code) { mutableIntStateOf(0) }
    var copied by remember(code) { mutableStateOf(false) }
    LaunchedEffect(code, taps) {
        if (taps == 0) return@LaunchedEffect
        copied = true
        delay(COPIED_SHOWN_MS)
        copied = false
    }
    TextButton(
        onClick = {
            clipboard.setText(AnnotatedString(code))
            taps++
        },
        modifier = modifier
    ) {
        Icon(
            if (copied) Icons.Default.Check else Icons.Default.ContentCopy,
            contentDescription = null,
            modifier = Modifier.size(18.dp)
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text(
            text = if (copied) "Copied" else "Copy code",
            // Screen readers say "Copied", but not the change back
            modifier = Modifier.semantics { if (copied) liveRegion = LiveRegionMode.Polite }
        )
    }
}

// A dot with a ring that grows and fades. Still when the phone turns animations off.
@Composable
private fun PulseDot() {
    val primary = MaterialTheme.colorScheme.primary
    val context = LocalContext.current
    val animate = remember {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
    }
    Box(modifier = Modifier.size(20.dp), contentAlignment = Alignment.Center) {
        if (animate) {
            val pulse = rememberInfiniteTransition(label = "pulse")
            val progress by pulse.animateFloat(
                initialValue = 0f,
                targetValue = 1f,
                animationSpec = infiniteRepeatable(tween(durationMillis = 1800, easing = LinearOutSlowInEasing)),
                label = "ring"
            )
            Box(
                modifier = Modifier
                    .size(20.dp)
                    .graphicsLayer {
                        val scale = 0.4f + progress
                        scaleX = scale
                        scaleY = scale
                        alpha = 0.8f * (1f - progress)
                    }
                    .border(2.dp, primary, CircleShape)
            )
        }
        Box(
            modifier = Modifier
                .size(9.dp)
                .background(primary, CircleShape)
        )
    }
}

@Composable
private fun ChoiceCard(heading: String, content: @Composable ColumnScope.() -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(text = heading, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Spacer(modifier = Modifier.height(8.dp))
            content()
        }
    }
}

@Composable
private fun Done(state: SignInState, showNotes: Boolean, onContinue: () -> Unit) {
    val label = state.accountLabel ?: "your textbee account"
    val name = state.deviceName.orEmpty()
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 64.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Icon(
            Icons.Default.CheckCircle,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(72.dp)
        )
        Spacer(modifier = Modifier.height(24.dp))
        Text(
            text = if (state.reconnected) "Reconnected to $label" else "Connected to $label",
            style = MaterialTheme.typography.headlineSmall,
            textAlign = TextAlign.Center
        )
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = if (state.reconnected) "This phone is \"$name\" again."
            else "This phone shows as \"$name\" in your dashboard.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
        if (showNotes) {
            val delivery = rememberDeliveryInputs()
            DeliveryNote(delivery)
            OldAppStep(
                state.oldAppStep, state.deviceName,
                canSend = delivery.snapshot.hasSendSmsPermission && !DeviceHealthRows.cannotSend(delivery)
            )
        }
        Spacer(modifier = Modifier.height(32.dp))
        Button(
            onClick = onContinue,
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
        ) {
            Text("Continue")
        }
    }
}

@Composable
private fun Problem(message: String?, actionLabel: String, onAction: () -> Unit, onCancel: () -> Unit) {
    Spacer(modifier = Modifier.height(64.dp))
    Text(
        text = message ?: DeviceLink.UNEXPECTED,
        style = MaterialTheme.typography.bodyLarge
    )
    Spacer(modifier = Modifier.height(32.dp))
    Button(
        onClick = onAction,
        modifier = Modifier
            .fillMaxWidth()
            .height(52.dp)
    ) {
        Text(actionLabel)
    }
    Spacer(modifier = Modifier.height(8.dp))
    TextButton(onClick = onCancel, modifier = Modifier.fillMaxWidth()) {
        Text("Cancel")
    }
}
