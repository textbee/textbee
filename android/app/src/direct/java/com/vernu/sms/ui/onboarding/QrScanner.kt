package com.vernu.sms.ui.onboarding

import androidx.activity.ComponentActivity
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

object QrScanner {
    // Registers the scanner. Call before the activity starts. Returns null when this build has none.
    fun register(activity: ComponentActivity, onScanned: (String) -> Unit): (() -> Unit)? {
        val launcher = activity.registerForActivityResult(ScanContract()) { result ->
            result?.contents?.let { onScanned(it.trim()) }
        }
        return {
            launcher.launch(ScanOptions().apply {
                setPrompt("Scan the QR code from textbee.dev/dashboard")
                setBeepEnabled(true)
                setOrientationLocked(false)
            })
        }
    }
}
