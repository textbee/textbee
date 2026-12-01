package com.vernu.sms.ui.onboarding

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import com.vernu.sms.helpers.DeviceLink

// Opened by the approval page with textbee://device-link/done. Brings the sign-in screen forward and
// closes the browser tab above it. The link carries no data and changes nothing.
class DeviceLinkReturnActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val data = intent?.data
        if (savedInstanceState == null && DeviceLink.isReturnLink(data?.scheme, data?.host, data?.path)) {
            try {
                startActivity(OnboardingActivity.returnIntent(this))
            } catch (e: Exception) {
                // Nothing to bring forward
            }
        }
        finish()
    }
}
