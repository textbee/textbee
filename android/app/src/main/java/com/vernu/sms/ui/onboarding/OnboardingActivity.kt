package com.vernu.sms.ui.onboarding

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.vernu.sms.AppConstants
import com.vernu.sms.helpers.DeviceHealthRows
import com.vernu.sms.helpers.DeviceLink
import com.vernu.sms.helpers.Diagnostics
import com.vernu.sms.helpers.SharedPreferenceHelper
import com.vernu.sms.ui.main.NewMainActivity
import com.vernu.sms.ui.onboarding.screens.*
import com.vernu.sms.ui.settings.DeviceHealthViewModel
import com.vernu.sms.ui.theme.TextbeeTheme

class OnboardingActivity : ComponentActivity() {

    companion object {
        private const val EXTRA_ADD_API_KEY = "add_api_key"
        private const val EXTRA_RETURN = "device_link_return"

        // Opens the connect step for a new API key, keeping this device and its settings
        fun addApiKeyIntent(context: Context): Intent =
            Intent(context, OnboardingActivity::class.java).putExtra(EXTRA_ADD_API_KEY, true)

        // Brings the open sign-in screen forward and closes the browser tab above it in the same task
        fun returnIntent(context: Context): Intent =
            Intent(context, OnboardingActivity::class.java)
                .putExtra(EXTRA_RETURN, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }

    private val viewModel: OnboardingViewModel by viewModels()
    private val signInViewModel: SignInViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A return link reaches onCreate only when no sign-in screen was open to bring forward
        if (intent.getBooleanExtra(EXTRA_RETURN, false) &&
            DeviceLink.returnOpensAppStart(savedInstanceState != null, signInViewModel.hasActiveSession)
        ) {
            exitToApp()
            return
        }
        // Kept with the sign-in, so a return after Android stopped the app still goes back to the app
        val addApiKey = DeviceLink.addsApiKey(intent.getBooleanExtra(EXTRA_ADD_API_KEY, false), signInViewModel.addingApiKey)
        signInViewModel.addingApiKey = addApiKey
        // Also after process death, when the saved state may be missing
        if (addApiKey && !viewModel.state.value.isAddingApiKey) {
            viewModel.startAddApiKey(
                SharedPreferenceHelper.getSharedPreferenceString(this, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, "") ?: ""
            )
        }
        val scanQr = QrScanner.register(this) { scanned -> viewModel.onQrScanned(scanned) }

        setContent {
            TextbeeTheme {
                val navController = rememberNavController()
                OnboardingNavGraph(
                    navController = navController,
                    viewModel = viewModel,
                    signInViewModel = signInViewModel,
                    addApiKey = addApiKey,
                    onExit = { exitToApp() },
                    onScanQr = scanQr,
                    onComplete = {
                        val intent = Intent(this, NewMainActivity::class.java)
                        intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
                        startActivity(intent)
                    }
                )
            }
        }
    }
}

// Shows what was open before, or the normal start when this screen is all the app had open
private fun ComponentActivity.exitToApp() {
    if (isTaskRoot) packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
    finish()
}

@Composable
private fun OnboardingNavGraph(
    navController: NavHostController,
    viewModel: OnboardingViewModel,
    signInViewModel: SignInViewModel,
    addApiKey: Boolean,
    onExit: () -> Unit,
    onScanQr: (() -> Unit)?,
    onComplete: () -> Unit
) {
    val context = LocalContext.current
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route
    var lastScreen by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(currentRoute) {
        if (currentRoute != null && currentRoute != lastScreen) {
            lastScreen = currentRoute
            Diagnostics.screen(context, "onboarding_$currentRoute")
        }
    }

    // A sign-in that was in progress when the app was stopped continues where it was
    val startDestination = rememberSaveable {
        when {
            signInViewModel.hasActiveSession -> "sign_in"
            addApiKey -> "credentials"
            else -> "welcome"
        }
    }
    val signInState by signInViewModel.state.collectAsState()
    // Moved to the saved setup state as soon as the sign-in is done, since the sign-in state is not saved.
    // Taken once, so a recreated screen does not bring back a question the user already answered.
    LaunchedEffect(signInState.phase) {
        if (signInState.phase == SignInPhase.DONE) viewModel.setOldAppStep(signInState.oldAppStep)
        if (signInState.phase == SignInPhase.DONE && signInViewModel.takeSuggestReceiveSms()) viewModel.setSuggestReceiveSms(true)
    }
    // Back to the connect step, unless the sign-in screen was already left
    val leaveSignIn = {
        if (navController.currentDestination?.route == "sign_in" && !navController.popBackStack()) {
            navController.navigate("credentials") { popUpTo("sign_in") { inclusive = true } }
        }
    }

    // Adding a key starts at the connect step; finishing or backing out returns to the home screen
    NavHost(navController = navController, startDestination = startDestination) {
        composable("welcome") {
            WelcomeScreen(
                onGetStarted = {
                    viewModel.setReturningUser(false)
                    navController.navigate("credentials")
                },
                onHaveDeviceId = {
                    viewModel.setReturningUser(true)
                    navController.navigate("credentials")
                }
            )
        }
        composable("credentials") {
            CredentialsScreen(
                viewModel = viewModel,
                onScanQr = onScanQr,
                // Adding a key saves from this step, with the stored device ID
                onNext = { if (addApiKey) viewModel.registerOrUpdateDevice(context) else navController.navigate("device_setup") },
                onBack = { if (!navController.popBackStack()) onExit() },
                onSaved = {
                    DeviceHealthRows.keySavedText(DeviceHealthViewModel.collect(context))?.let {
                        Toast.makeText(context.applicationContext, it, Toast.LENGTH_LONG).show()
                    }
                    onExit()
                },
                onSignIn = {
                    signInViewModel.start()
                    navController.navigate("sign_in") { launchSingleTop = true }
                },
                keyFallback = signInState.keyFallback,
                onKeyFallbackShown = { signInViewModel.clearKeyFallback() }
            )
        }
        composable("sign_in") {
            val continueAfterSignIn = { deviceId: String, deviceName: String ->
                if (addApiKey) {
                    onExit()
                } else {
                    // The name and the device were chosen in the browser, so device setup is skipped.
                    // The connect steps leave the back stack: the phone is connected now.
                    viewModel.setRegistered(deviceId, deviceName)
                    navController.navigate("permissions") { popUpTo(navController.graph.id) { inclusive = true } }
                }
            }
            SignInScreen(
                viewModel = signInViewModel,
                onLeave = { startedWithoutSignIn ->
                    val deviceId = SharedPreferenceHelper.getSharedPreferenceString(context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, "")
                    val apiKey = SharedPreferenceHelper.getSharedPreferenceString(context, AppConstants.SHARED_PREFS_API_KEY_KEY, "")
                    // Restored after the connection was saved: go on as "Continue" would
                    if (DeviceLink.continuesAfterRestore(startedWithoutSignIn, deviceId, apiKey)) {
                        val name = SharedPreferenceHelper.getSharedPreferenceString(context, AppConstants.SHARED_PREFS_DEVICE_NAME_KEY, "")
                        continueAfterSignIn(deviceId.orEmpty(), name.orEmpty())
                    } else {
                        leaveSignIn()
                    }
                },
                onContinue = continueAfterSignIn
            )
        }
        composable("device_setup") {
            DeviceSetupScreen(
                viewModel = viewModel,
                onSuccess = { navController.navigate("permissions") },
                onBack = { navController.popBackStack() }
            )
        }
        composable("permissions") {
            PermissionsScreen(
                onContinue = {
                    val askForBattery = DeviceHealthRows.showsBatteryStep(DeviceHealthViewModel.collect(context))
                    if (askForBattery) viewModel.setBatteryStepShown()
                    navController.navigate(if (askForBattery) "battery" else "setup_complete") { launchSingleTop = true }
                },
                // After sign-in this is the first screen, and there is nothing to go back to
                onBack = if (navController.previousBackStackEntry != null) {
                    { navController.popBackStack() }
                } else null
            )
        }
        composable("battery") {
            BatteryStepScreen(
                // Leaves the back stack, so back from the last screen goes to the permissions as it always did
                onContinue = {
                    navController.navigate("setup_complete") {
                        popUpTo("battery") { inclusive = true }
                        launchSingleTop = true
                    }
                }
            )
        }
        composable("setup_complete") {
            SetupCompleteScreen(
                viewModel = viewModel,
                onOpenDashboard = onComplete
            )
        }
    }
}
