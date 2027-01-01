package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BatterySettingsTest {
    private val ownManagers = listOf("Xiaomi", "HUAWEI", "HONOR", "OPPO", "realme", "vivo", "OnePlus", "TECNO", "INFINIX", "itel")

    @Test
    fun fromAndroid12TheAppsOwnPageOpens() {
        for (sdk in listOf(31, 33, 34, 36)) {
            for (brand in listOf("Google", "motorola", "HMD Global", ""))
                assertEquals(brand, BatteryScreen.APP_BATTERY, BatterySettings.screen(brand, sdk))
            assertEquals(BatteryScreen.APP_DETAILS, BatterySettings.screen("samsung", sdk))
        }
    }

    @Test
    fun brandsWithTheirOwnBatteryManagerKeepTheList() {
        for (brand in ownManagers) for (sdk in listOf(24, 30, 31, 36))
            assertEquals("$brand $sdk", BatteryScreen.LIST, BatterySettings.screen(brand, sdk))
    }

    @Test
    fun beforeAndroid12EveryPhoneGetsTheList() {
        for (brand in ownManagers + listOf("Google", "samsung")) for (sdk in listOf(24, 30))
            assertEquals("$brand $sdk", BatteryScreen.LIST, BatterySettings.screen(brand, sdk))
    }

    @Test
    fun theAppInfoPageIsTheFallback() {
        assertEquals(listOf(BatteryScreen.APP_BATTERY, BatteryScreen.APP_DETAILS), BatterySettings.screensToTry("Google", 35))
        assertEquals(listOf(BatteryScreen.APP_DETAILS), BatterySettings.screensToTry("samsung", 35))
        assertEquals(listOf(BatteryScreen.LIST, BatteryScreen.APP_DETAILS), BatterySettings.screensToTry("Xiaomi", 35))
    }

    @Test
    fun eachScreenHasItsIntent() {
        fun target(screen: BatteryScreen) = BatterySettings.target(screen, "com.vernu.sms")
        assertEquals(SettingsTarget("android.settings.VIEW_ADVANCED_POWER_USAGE_DETAIL", "package:com.vernu.sms"),
            target(BatteryScreen.APP_BATTERY))
        assertEquals(SettingsTarget("android.settings.APPLICATION_DETAILS_SETTINGS", "package:com.vernu.sms"),
            target(BatteryScreen.APP_DETAILS))
        // With a package this one would not open
        assertEquals(SettingsTarget("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS", null), target(BatteryScreen.LIST))
    }

    @Test
    fun theStepsFitTheScreen() {
        for (sdk in listOf(31, 33)) assertEquals(
            listOf("If you do not see Unrestricted, tap Battery.", "Choose Unrestricted."), BatterySettings.steps("Google", sdk))
        for (sdk in listOf(34, 35, 36)) assertEquals(
            listOf("If you do not see Unrestricted, tap Battery or the text Allow background usage.", "Choose Unrestricted."),
            BatterySettings.steps("Google", sdk))
        assertEquals(listOf("Tap Battery.", "Choose Unrestricted."), BatterySettings.steps("samsung", 34))
        val find = "Find textbee in the list. If it is not there, show all apps."
        assertEquals(listOf(find, "Turn off the switch for textbee."), BatterySettings.steps("samsung", 30))
        assertEquals(listOf(find, "Tap it and choose Unrestricted or Don't optimize."), BatterySettings.steps("Xiaomi", 34))
        assertEquals(listOf(find, "Tap it and choose Unrestricted or Don't optimize."), BatterySettings.steps("Google", 30))
    }

    @Test
    fun theHintFitsTheScreenThatOpened() {
        fun hint(screen: BatteryScreen, brand: String, sdk: Int) = BatterySettings.hint(screen, brand, sdk)
        for (sdk in listOf(35, 36)) assertEquals("Tap the text Allow background usage, then choose Unrestricted.",
            hint(BatteryScreen.APP_BATTERY, "Google", sdk))
        assertEquals("Choose Unrestricted. It can be under Allow background usage.", hint(BatteryScreen.APP_BATTERY, "Google", 34))
        assertEquals("Choose Unrestricted.", hint(BatteryScreen.APP_BATTERY, "Google", 33))
        // Also when the battery page did not open
        for (brand in listOf("samsung", "Google"))
            assertEquals("Tap Battery, then choose Unrestricted.", hint(BatteryScreen.APP_DETAILS, brand, 35))
        assertEquals("Open Battery, then turn off battery optimization for textbee.", hint(BatteryScreen.APP_DETAILS, "Google", 30))
        assertEquals("In all apps, find textbee and turn off its switch.", hint(BatteryScreen.LIST, "samsung", 30))
        assertEquals("In all apps, find textbee and choose Unrestricted or Don't optimize.", hint(BatteryScreen.LIST, "Xiaomi", 35))
    }

    @Test
    fun everyHintIsShort() {
        for (screen in BatteryScreen.values()) for (brand in ownManagers + listOf("Google", "samsung")) for (sdk in 24..36)
            BatterySettings.hint(screen, brand, sdk).let { assertTrue(it, it.length <= 70) }
    }
}
