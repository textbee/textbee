package com.vernu.sms.helpers

import android.content.Context
import android.util.Log
import com.google.gson.Gson
import com.google.gson.annotations.SerializedName
import java.io.File

/** One sign-in in progress. After approval it also holds the key until the connect is finished. */
data class DeviceLinkSession(
    val displayCode: String = "",
    val linkUrl: String? = null,
    val manualUrl: String = DeviceLink.FALLBACK_MANUAL_URL,
    val pollToken: String = "",
    val pollSeconds: Double? = null,
    val startedAtMs: Long = 0L,
    val browserOpened: Boolean = false,
    val apiKey: String? = null,
    val deviceId: String? = null,
    val deviceName: String? = null,
    // The account label. The stored name stays, so a saved sign-in reads back after an update.
    @SerializedName("accountEmail") val accountLabel: String? = null,
    val reconnected: Boolean = false,
    val enable: Boolean = false,
    // Started to reconnect this device, so finishing goes back to the app. Missing in older saves means a first setup.
    val addingApiKey: Boolean = false,
    // Phone clock time when the code stops working, for the time left after a restart. Missing in older saves.
    val codeEndsAtMs: Long? = null,
    // From the approval: setup asks to receive SMS. Missing in older saves means no.
    val suggestReceiveSms: Boolean = false,
) {
    val isApproved: Boolean get() = !apiKey.isNullOrEmpty() && !deviceId.isNullOrEmpty()

    // A pending sign-in resumes while its code can still be approved, an approved one for a day
    fun canResume(nowMs: Long): Boolean =
        if (isApproved) !DeviceLink.finishTimeUp(startedAtMs, nowMs)
        else pollToken.isNotEmpty() && displayCode.isNotEmpty() && !DeviceLink.waitTimeUp(startedAtMs, nowMs)
}

// Kept in no-backup storage, so a sign-in survives the app being stopped while the browser is open
object DeviceLinkStore {
    private const val TAG = "DeviceLinkStore"
    private const val FILE_NAME = "device_link.json"
    private val gson = Gson()

    fun load(context: Context): DeviceLinkSession? = load(dir(context))

    fun save(context: Context, session: DeviceLinkSession): Boolean = save(dir(context), session)

    fun clear(context: Context) = clear(dir(context))

    /** Null when nothing is stored or the stored text cannot be read. */
    fun load(dir: File?): DeviceLinkSession? = if (dir == null) null else try {
        val file = File(dir, FILE_NAME)
        if (file.exists()) gson.fromJson(file.readText(), DeviceLinkSession::class.java) else null
    } catch (e: Exception) {
        log("Sign-in state not read: ${e.message}")
        null
    }

    /** False when the state could not be written, for example when the storage is full. */
    fun save(dir: File?, session: DeviceLinkSession): Boolean {
        if (dir == null) return false
        return try {
            val file = File(dir, FILE_NAME)
            val temp = File(dir, "$FILE_NAME.tmp")
            temp.writeText(gson.toJson(session))
            if (!temp.renameTo(file)) {
                file.writeText(gson.toJson(session))
                temp.delete()
            }
            true
        } catch (e: Exception) {
            log("Sign-in state not saved: ${e.message}")
            false
        }
    }

    fun clear(dir: File?) {
        if (dir == null) return
        val file = File(dir, FILE_NAME)
        try {
            // A file that cannot be deleted is emptied, so it never reads back as a live sign-in
            if (!file.delete() && file.exists()) file.writeText("")
        } catch (e: Exception) {
            log("Sign-in state not cleared: ${e.message}")
        }
    }

    private fun dir(context: Context): File? = try {
        context.applicationContext.noBackupFilesDir
    } catch (e: Exception) {
        null
    }

    private fun log(message: String) {
        try {
            Log.w(TAG, message)
        } catch (e: RuntimeException) {
            // Unit tests run without the Android log
        }
    }
}
