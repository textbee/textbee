package com.vernu.sms.ui.onboarding

import androidx.activity.ComponentActivity

object QrScanner {
    // This build has no scanner
    fun register(activity: ComponentActivity, onScanned: (String) -> Unit): (() -> Unit)? = null
}
