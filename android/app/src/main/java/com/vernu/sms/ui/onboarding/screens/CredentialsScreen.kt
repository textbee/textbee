package com.vernu.sms.ui.onboarding.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.vernu.sms.helpers.ApiKeyInput
import com.vernu.sms.helpers.ApiKeyMask
import com.vernu.sms.helpers.ChannelLinks
import com.vernu.sms.helpers.Links
import com.vernu.sms.ui.onboarding.OnboardingViewModel
import com.vernu.sms.ui.components.AppOutlinedButton

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun CredentialsScreen(
    viewModel: OnboardingViewModel,
    // Null in builds without the QR scanner
    onScanQr: (() -> Unit)?,
    onNext: () -> Unit,
    onBack: () -> Unit,
    onSaved: () -> Unit = {},
    onSignIn: () -> Unit = {},
    // Set when sign-in cannot be used: the API key tabs open with this text
    keyFallback: String? = null,
    onKeyFallbackShown: () -> Unit = {}
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current
    // The API key tabs are today's screen, behind "Use an API key instead"
    var showKeyTabs by rememberSaveable { mutableStateOf(false) }
    var fallbackMessage by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(keyFallback) {
        if (keyFallback != null) {
            showKeyTabs = true
            fallbackMessage = keyFallback
            onKeyFallbackShown()
        }
    }
    val closeKeyTabs = {
        showKeyTabs = false
        fallbackMessage = null
    }
    BackHandler(enabled = showKeyTabs, onBack = closeKeyTabs)
    var selectedTab by remember { mutableStateOf(if (onScanQr != null) 0 else 1) }
    var showApiKey by remember { mutableStateOf(false) }
    val tabs = listOf("Scan QR Code", "Enter Manually")
    val adding = state.isAddingApiKey
    val keyProblem = ApiKeyInput.problem(state.apiKey)
    val keyMessage = keyProblem ?: ApiKeyInput.hint(state.apiKey)

    if (adding) {
        LaunchedEffect(Unit) {
            viewModel.registrationSuccess.collect { onSaved() }
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = {},
                    navigationIcon = {
                        IconButton(onClick = { if (showKeyTabs) closeKeyTabs() else onBack() }) {
                            Icon(Icons.Default.ArrowBack, contentDescription = "Back")
                        }
                    }
                )
            }
        ) { padding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .consumeWindowInsets(padding)
                    .imePadding()
                    .padding(horizontal = 24.dp)
                    .verticalScroll(rememberScrollState())
            ) {
                Spacer(modifier = Modifier.height(8.dp))

                if (!showKeyTabs) {
                    SignInChoice(
                        adding = adding,
                        onSignIn = onSignIn,
                        onUseApiKey = { showKeyTabs = true }
                    )
                } else {
                    fallbackMessage?.let { message ->
                        SetupErrorCard(message = message, onDismiss = { fallbackMessage = null })
                        Spacer(modifier = Modifier.height(16.dp))
                    }

                    if (!adding) {
                        StepIndicator(current = 1, total = 3)
                        Spacer(modifier = Modifier.height(24.dp))
                    }

                    Text(
                        text = if (adding) "Add a new API key" else "Connect your account",
                        style = MaterialTheme.typography.headlineMedium
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = if (adding)
                            "Create a new API key in the dashboard, then ${if (onScanQr != null) "scan it or paste it" else "paste it"} here. This phone keeps its device ID and settings."
                        else
                            "Enter your API key from your textbee.dev dashboard",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    val registerUrl = ChannelLinks.register
                    if (!adding && registerUrl != null) TextButton(
                        onClick = {
                            Links.open(context, registerUrl)
                        },
                        contentPadding = PaddingValues(0.dp)
                    ) {
                        Text(
                            text = "Don't have an account? Sign up free",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    if (onScanQr != null) {
                        TabRow(selectedTabIndex = selectedTab) {
                            tabs.forEachIndexed { index, title ->
                                Tab(
                                    selected = selectedTab == index,
                                    onClick = { selectedTab = index },
                                    text = { Text(title) }
                                )
                            }
                        }

                        Spacer(modifier = Modifier.height(24.dp))
                    }

                    when {
                        selectedTab == 0 && onScanQr != null -> QrTab(
                            apiKey = state.apiKey,
                            isQrScanned = state.isQrScanned,
                            onScanQr = onScanQr,
                            onSwitchToManual = { selectedTab = 1 }
                        )
                        else -> ManualTab(
                            apiKey = state.apiKey,
                            showApiKey = showApiKey,
                            message = keyMessage,
                            isError = keyProblem != null,
                            onApiKeyChange = { viewModel.setApiKey(it) },
                            onToggleVisibility = { showApiKey = !showApiKey }
                        )
                    }

                    // The manual tab shows the message under its field
                    keyMessage?.takeIf { selectedTab == 0 }?.let { message ->
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = message,
                            style = MaterialTheme.typography.bodySmall,
                            color = if (keyProblem != null) MaterialTheme.colorScheme.error
                            else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    if (adding) {
                        state.errorMessage?.let { error ->
                            Spacer(modifier = Modifier.height(16.dp))
                            SetupErrorCard(message = error, onDismiss = { viewModel.clearError() })
                        }
                    }

                    Spacer(modifier = Modifier.height(32.dp))

                    Button(
                        onClick = onNext,
                        enabled = ApiKeyInput.canSubmit(state.apiKey) && !state.isLoading,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(52.dp)
                    ) {
                        Text(if (adding) "Save API key" else "Next →")
                    }

                    Spacer(modifier = Modifier.height(24.dp))
                }
            }
        }
        if (adding && state.isLoading) SetupLoadingOverlay()
    }
}

@Composable
private fun SignInChoice(
    adding: Boolean,
    onSignIn: () -> Unit,
    onUseApiKey: () -> Unit
) {
    if (!adding) {
        StepIndicator(current = 1, total = 3)
        Spacer(modifier = Modifier.height(24.dp))
    }
    Text(
        text = "Connect this phone",
        style = MaterialTheme.typography.headlineMedium
    )
    Spacer(modifier = Modifier.height(32.dp))
    Button(
        onClick = onSignIn,
        modifier = Modifier
            .fillMaxWidth()
            .height(52.dp)
    ) {
        Text("Sign in with textbee")
    }
    Spacer(modifier = Modifier.height(8.dp))
    TextButton(
        onClick = onUseApiKey,
        modifier = Modifier.fillMaxWidth()
    ) {
        Text("Use an API key instead")
    }
    if (!adding) {
        Spacer(modifier = Modifier.height(16.dp))
        TextButton(
            onClick = onSignIn,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                text = "Don't have an account? Sign up free",
                style = MaterialTheme.typography.bodySmall
            )
        }
    }
    Spacer(modifier = Modifier.height(24.dp))
}

@Composable
private fun QrTab(
    apiKey: String,
    isQrScanned: Boolean,
    onScanQr: () -> Unit,
    onSwitchToManual: () -> Unit
) {
    val context = LocalContext.current

    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "1. Go to your textbee.dev dashboard",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f)
                )
                ChannelLinks.dashboard?.let { url ->
                    TextButton(
                        onClick = {
                            Links.open(context, url)
                        },
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)
                    ) {
                        Text("Open", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            Text(
                text = "2. Click \"Register Device\" or \"Generate API Key\"",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth()
            )
            Text(
                text = "3. Scan the QR code shown on screen",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth()
            )
        }

        Spacer(modifier = Modifier.height(24.dp))

        if (isQrScanned && apiKey.isNotEmpty()) {
            Card(
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.primaryContainer
                ),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        Icons.Default.Check,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Spacer(modifier = Modifier.width(12.dp))
                    Column {
                        Text(
                            text = "QR scanned successfully",
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.primary
                        )
                        Text(
                            text = ApiKeyMask.format(apiKey),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
            Spacer(modifier = Modifier.height(16.dp))
            AppOutlinedButton(onClick = onScanQr) {
                Icon(Icons.Default.QrCodeScanner, contentDescription = null)
                Spacer(modifier = Modifier.width(8.dp))
                Text("Scan Again")
            }
        } else {
            Button(
                onClick = onScanQr,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
            ) {
                Icon(Icons.Default.QrCodeScanner, contentDescription = null)
                Spacer(modifier = Modifier.width(8.dp))
                Text("Scan QR Code")
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        TextButton(onClick = onSwitchToManual) {
            Text("Enter manually instead")
        }
    }
}

@Composable
private fun ManualTab(
    apiKey: String,
    showApiKey: Boolean,
    message: String?,
    isError: Boolean,
    onApiKeyChange: (String) -> Unit,
    onToggleVisibility: () -> Unit
) {
    val context = LocalContext.current

    OutlinedTextField(
        value = apiKey,
        onValueChange = onApiKeyChange,
        label = { Text("API Key") },
        isError = isError,
        supportingText = message?.let { { Text(it) } },
        placeholder = { Text("Paste your API key here") },
        visualTransformation = if (showApiKey) VisualTransformation.None else PasswordVisualTransformation(),
        trailingIcon = {
            IconButton(onClick = onToggleVisibility) {
                Icon(
                    imageVector = if (showApiKey) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                    contentDescription = if (showApiKey) "Hide" else "Show"
                )
            }
        },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        modifier = Modifier.fillMaxWidth(),
        singleLine = true
    )
    val dashboardUrl = ChannelLinks.dashboard
    if (dashboardUrl != null) {
        TextButton(
            onClick = {
                Links.open(context, dashboardUrl)
            },
            contentPadding = PaddingValues(0.dp)
        ) {
            Text(
                text = "Get your API key at app.textbee.dev/dashboard",
                style = MaterialTheme.typography.bodySmall
            )
        }
    } else {
        Text(
            text = "Get your API key at app.textbee.dev/dashboard",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(vertical = 8.dp)
        )
    }
}
