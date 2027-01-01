package com.vernu.sms.helpers

import android.content.Context
import android.os.PowerManager
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Some Android versions save the battery choice only after the user has left the settings page, so the
 * value read on resume can be old. [SettingsChangeWatcher] runs this while an activity is open.
 */
object BatteryRecheck {
    // 300 ms, 1 s and 3 s after the resume
    val WAITS_MS = listOf(300L, 700L, 2_000L)

    private val _lateChanges = MutableStateFlow(0)

    /** Goes up when the setting turned Unrestricted after the resume. The screens then read it again. */
    val lateChanges: StateFlow<Int> = _lateChanges.asStateFlow()

    fun announce() = _lateChanges.update { it + 1 }

    /** Reads again only while the setting is restricted, and calls [onLate] once when it no longer is. */
    suspend fun run(read: () -> Boolean?, onLate: () -> Unit, wait: suspend (Long) -> Unit = { delay(it) }) {
        if (read() != false) return
        for (ms in WAITS_MS) {
            wait(ms)
            if (read() == true) {
                onLate()
                return
            }
        }
    }

    /** Null when it cannot be read. */
    fun ignoringOptimizations(context: Context): Boolean? = try {
        (context.getSystemService(Context.POWER_SERVICE) as? PowerManager)
            ?.isIgnoringBatteryOptimizations(context.packageName)
    } catch (e: Exception) {
        null
    }
}
