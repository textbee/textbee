package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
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
    fun theStepsFitTheScreen() {
        assertEquals(listOf("Choose Unrestricted."), BatterySettings.steps("Google", 31))
        assertEquals(listOf("Choose Unrestricted."), BatterySettings.steps("Google", 33))
        for (sdk in listOf(34, 35, 36)) assertEquals(
            listOf("If you see Allow background usage, tap the text.", "Choose Unrestricted."), BatterySettings.steps("Google", sdk))
        assertEquals(listOf("Tap Battery.", "Choose Unrestricted."), BatterySettings.steps("samsung", 34))
        val find = "Find textbee in the list. If it is not there, show all apps."
        assertEquals(listOf(find, "Turn off the switch for textbee."), BatterySettings.steps("samsung", 30))
        assertEquals(listOf(find, "Tap it and choose Unrestricted or Don't optimize."), BatterySettings.steps("Xiaomi", 34))
        assertEquals(listOf(find, "Tap it and choose Unrestricted or Don't optimize."), BatterySettings.steps("Google", 30))
    }
}
