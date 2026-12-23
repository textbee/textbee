package com.vernu.sms.helpers

import com.google.android.gms.common.ConnectionResult

// The request a setup submit makes: update this device ID, or register a new device
data class DeviceRequest(val update: Boolean, val deviceId: String = "")

object RegistrationChecks {
    // The dashboard shows device ids as 24-character hex strings.
    private val DEVICE_ID_PATTERN = Regex("^[0-9a-fA-F]{24}$")

    const val INVALID_DEVICE_ID =
        "This Device ID is not valid. A Device ID has 24 characters, only 0-9 and a-f. Copy it from your textbee dashboard."

    @JvmStatic
    fun isValidDeviceId(id: String): Boolean = DEVICE_ID_PATTERN.matches(id.trim())

    // A push naming another device reached a token this phone used before; no id means this phone
    fun isForOtherDevice(pushDeviceId: String?, storedDeviceId: String?): Boolean =
        !pushDeviceId.isNullOrEmpty() && pushDeviceId != storedDeviceId

    // Work tied to a device id runs only for the stored one; no id (older input) runs as before
    @JvmStatic
    fun isCurrentDevice(workDeviceId: String?, storedDeviceId: String?): Boolean =
        workDeviceId == null || (!storedDeviceId.isNullOrEmpty() && workDeviceId == storedDeviceId)

    // A rejected key is still a registration; only a missing id or key stops sending
    @JvmStatic
    fun hasRegistration(deviceId: String?, apiKey: String?): Boolean =
        !deviceId.isNullOrEmpty() && !apiKey.isNullOrEmpty()

    // Adding an API key always updates the stored device and never registers a new one. Null when no device is stored.
    fun deviceRequest(
        addingApiKey: Boolean, storedDeviceId: String,
        returningUser: Boolean, useExistingDeviceId: Boolean, enteredDeviceId: String,
    ): DeviceRequest? = when {
        addingApiKey -> storedDeviceId.takeIf { it.isNotEmpty() }?.let { DeviceRequest(true, it) }
        returningUser || (useExistingDeviceId && enteredDeviceId.isNotEmpty()) -> DeviceRequest(true, enteredDeviceId)
        else -> DeviceRequest(false)
    }

    /** How to get push back on this phone, or null when the user cannot change it. */
    fun playServicesTip(status: Int?): String? = when (status) {
        ConnectionResult.SERVICE_VERSION_UPDATE_REQUIRED ->
            "Google Play services is out of date on this phone. Update it to get messages at once."
        ConnectionResult.SERVICE_DISABLED ->
            "Google Play services is turned off on this phone. Turn it on in Settings > Apps to get messages at once."
        else -> null
    }
}
