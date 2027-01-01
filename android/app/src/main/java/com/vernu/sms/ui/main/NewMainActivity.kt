package com.vernu.sms.ui.main

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.vernu.sms.helpers.DeviceConfig
import com.vernu.sms.helpers.DeviceDisconnect
import com.vernu.sms.helpers.Diagnostics
import com.vernu.sms.helpers.HeartbeatManager
import com.vernu.sms.helpers.PullClient
import com.vernu.sms.helpers.RatingRequest
import com.vernu.sms.helpers.RecoveryPoll
import com.vernu.sms.helpers.VersionTracker
import com.vernu.sms.ui.dashboard.DashboardScreen
import com.vernu.sms.ui.messages.MessagesScreen
import com.vernu.sms.ui.onboarding.OnboardingActivity
import com.vernu.sms.ui.settings.DeviceHealthScreen
import com.vernu.sms.ui.settings.SMSFilterScreen
import com.vernu.sms.ui.settings.SettingsScreen
import com.vernu.sms.ui.theme.TextbeeTheme
import kotlinx.coroutines.delay

enum class MainDestination(val label: String, val icon: ImageVector) {
    DASHBOARD("Dashboard", Icons.Default.Dashboard),
    MESSAGES("Activity", Icons.Default.History),
    SETTINGS("Settings", Icons.Default.Settings)
}

class NewMainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (DeviceConfig.pullEnabled(this)) PullClient.claimNow(this, "app_open")
        else RecoveryPoll.runAsync(this, "app_open")
        if (VersionTracker.hasVersionChanged(this)) VersionTracker.reportVersionToServer(applicationContext)
        setContent {
            TextbeeTheme {
                val navController = rememberNavController()
                MainScaffold(
                    navController = navController,
                    onDisconnect = {
                        DeviceDisconnect.start(this) { app ->
                            Diagnostics.identify(app)
                            app.startActivity(
                                Intent(app, OnboardingActivity::class.java).apply {
                                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
                                }
                            )
                        }
                    }
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        Diagnostics.onForeground(this)
        // Also when an activity that is still open comes back
        HeartbeatManager.triggerIfStale(this)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MainScaffold(
    navController: NavHostController,
    onDisconnect: () -> Unit
) {
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route
    val showBottomBar = currentRoute != "filters" && currentRoute != "health"
    val context = LocalContext.current
    var lastScreen by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(currentRoute) {
        if (currentRoute != null && currentRoute != lastScreen) {
            lastScreen = currentRoute
            Diagnostics.screen(context, currentRoute.lowercase())
        }
    }

    // Each time the app comes to the front on the home screen; leaving the app stops it
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(lifecycleOwner) {
        val activity = context as? Activity ?: return@LaunchedEffect
        val lifecycle = lifecycleOwner.lifecycle
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            delay(RatingRequest.OPEN_DELAY_MS)
            RatingRequest.askOnOpen(activity) {
                // A dialog of the app takes the focus
                lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && activity.hasWindowFocus() &&
                    navController.currentDestination?.route == MainDestination.DASHBOARD.name
            }
        }
    }

    // From Android 15 the app draws under the system bars. Each screen's top bar
    // takes the status bar, this frame only the navigation bar.
    Scaffold(
        contentWindowInsets = WindowInsets.navigationBars
            .union(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal)),
        bottomBar = {
            if (showBottomBar) {
                NavigationBar(
                    containerColor = MaterialTheme.colorScheme.surface,
                    tonalElevation = 4.dp
                ) {
                    MainDestination.values().forEach { dest ->
                        val selected = currentRoute == dest.name
                        NavigationBarItem(
                            selected = selected,
                            onClick = {
                                navController.navigate(dest.name) {
                                    popUpTo(navController.graph.findStartDestination().id) {
                                        saveState = true
                                    }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                            icon = {
                                Icon(
                                    dest.icon,
                                    contentDescription = dest.label,
                                    modifier = Modifier.size(24.dp)
                                )
                            },
                            label = {
                                Text(
                                    dest.label,
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal
                                )
                            },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = MaterialTheme.colorScheme.primary,
                                selectedTextColor = MaterialTheme.colorScheme.primary,
                                indicatorColor = MaterialTheme.colorScheme.surfaceVariant,
                                unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                                unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        )
                    }
                }
            }
        }
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = MainDestination.DASHBOARD.name,
            modifier = Modifier.padding(innerPadding).consumeWindowInsets(innerPadding)
        ) {
            composable(MainDestination.DASHBOARD.name) {
                DashboardScreen(onNavigateToHealth = { navController.navigate("health") { launchSingleTop = true } })
            }
            composable(MainDestination.MESSAGES.name) {
                MessagesScreen()
            }
            composable(MainDestination.SETTINGS.name) {
                SettingsScreen(
                    onNavigateToFilters = { navController.navigate("filters") },
                    onNavigateToHealth = { navController.navigate("health") },
                    onDisconnect = onDisconnect
                )
            }
            composable("filters") {
                SMSFilterScreen(onNavigateBack = { navController.popBackStack() })
            }
            composable("health") {
                DeviceHealthScreen(onNavigateBack = { navController.popBackStack() })
            }
        }
    }
}
