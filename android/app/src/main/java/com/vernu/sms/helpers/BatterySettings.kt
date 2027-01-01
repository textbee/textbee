package com.vernu.sms.helpers

// The system screen where the user sets the battery usage of textbee
enum class BatteryScreen {
    // The battery page of textbee
    APP_BATTERY,
    // The app info page, which has a Battery row
    APP_DETAILS,
    // The list of all apps
    LIST
}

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

    /** What to tap on the screen that [screen] names. */
    fun steps(manufacturer: String, sdkInt: Int): List<String> = when (screen(manufacturer, sdkInt)) {
        BatteryScreen.APP_BATTERY -> listOfNotNull(
            // Android 15 and some versions of 14 have one more page. The switch next to the text does not open it.
            "If you see Allow background usage, tap the text.".takeIf { sdkInt >= 34 },
            "Choose Unrestricted.",
        )
        BatteryScreen.APP_DETAILS -> listOf("Tap Battery.", "Choose Unrestricted.")
        BatteryScreen.LIST -> listOf(
            "Find textbee in the list. If it is not there, show all apps.",
            // The list of older Samsung phones has a switch for each app
            if ("samsung" in manufacturer.lowercase()) "Turn off the switch for textbee."
            else "Tap it and choose Unrestricted or Don't optimize.",
        )
    }
}
