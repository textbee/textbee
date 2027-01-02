package com.vernu.sms.helpers

import android.provider.Settings

// The system screen where the user sets the battery usage of textbee
enum class BatteryScreen {
    // The battery page of textbee
    APP_BATTERY,
    // The app info page, which has a Battery row
    APP_DETAILS,
    // The list of all apps
    LIST
}

// An intent in plain values, so a unit test can check it
data class SettingsTarget(val action: String, val uri: String?)

object BatterySettings {
    /**
     * From Android 12 the pages of the app have the Unrestricted setting. On phones with their own battery
     * manager those pages can change another setting, so they keep the list.
     */
    fun screen(manufacturer: String, sdkInt: Int): BatteryScreen {
        val brand = DeviceHealthRows.oemTips(manufacturer)?.first
        return when {
            sdkInt < 31 -> BatteryScreen.LIST
            brand == null -> BatteryScreen.APP_BATTERY
            brand == "Samsung" -> BatteryScreen.APP_DETAILS
            else -> BatteryScreen.LIST
        }
    }

    /** The screens to open, in order: the next one only when the phone does not have the one before. */
    fun screensToTry(manufacturer: String, sdkInt: Int): List<BatteryScreen> =
        listOf(screen(manufacturer, sdkInt), BatteryScreen.APP_DETAILS).distinct()

    fun target(screen: BatteryScreen, packageName: String): SettingsTarget = when (screen) {
        // Not in the SDK, but in Android since 12
        BatteryScreen.APP_BATTERY -> SettingsTarget("android.settings.VIEW_ADVANCED_POWER_USAGE_DETAIL", "package:$packageName")
        BatteryScreen.APP_DETAILS -> SettingsTarget(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName")
        BatteryScreen.LIST -> SettingsTarget(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS, null)
    }

    /**
     * The steps on the setup screen. The app cannot know for sure that its battery page will open and not
     * the app info page, so those steps are true on both.
     */
    fun steps(manufacturer: String, sdkInt: Int): List<String> = when (screen(manufacturer, sdkInt)) {
        BatteryScreen.APP_BATTERY -> listOf(
            // The switch next to the text does not open the page with the choice
            if (sdkInt >= 34) "If you do not see Unrestricted, tap Battery or the text Allow background usage."
            else "If you do not see Unrestricted, tap Battery.",
            "Choose Unrestricted.",
        )
        BatteryScreen.APP_DETAILS -> listOf("Tap Battery.", "Choose Unrestricted.")
        BatteryScreen.LIST -> listOf(
            "Find textbee in the list. If it is not there, show all apps.",
            if (hasSwitches(manufacturer)) "Turn off the switch for textbee."
            else "Tap it and choose Unrestricted or Don't optimize.",
        )
    }

    /** One line for the screen that did open. Android shows at most two lines of it. */
    fun hint(opened: BatteryScreen, manufacturer: String, sdkInt: Int): String = when (opened) {
        BatteryScreen.APP_BATTERY -> when {
            sdkInt >= 35 -> "Tap the text Allow background usage, then choose Unrestricted."
            // Only some versions of Android 14 have the extra page
            sdkInt == 34 -> "Choose Unrestricted. It can be under Allow background usage."
            else -> "Choose Unrestricted."
        }
        BatteryScreen.APP_DETAILS -> when {
            sdkInt < 31 -> "Open Battery, then turn off battery optimization for textbee."
            else -> "Tap Battery, then choose Unrestricted."
        }
        // The list can open with only the apps that are not optimized, so without textbee
        BatteryScreen.LIST ->
            if (hasSwitches(manufacturer)) "In all apps, find textbee and turn off its switch."
            else "In all apps, find textbee and choose Unrestricted or Don't optimize."
    }

    // The list of older Samsung phones, the only ones that get it
    private fun hasSwitches(manufacturer: String) = "samsung" in manufacturer.lowercase()
}
