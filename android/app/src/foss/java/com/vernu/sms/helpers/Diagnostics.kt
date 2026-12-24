package com.vernu.sms.helpers

import android.content.Context

// This build sends no crash reports and no screen views
object Diagnostics {
    @JvmStatic
    fun init(context: Context) {}

    @JvmStatic
    fun identify(context: Context) {}

    @JvmStatic
    fun setAnalyticsEnabled(context: Context, enabled: Boolean) {}

    @JvmStatic
    fun breadcrumb(event: String, smsId: String? = null) {}

    @JvmStatic
    fun record(throwable: Throwable, message: String, customData: Map<String, Any?>?) {}

    @JvmStatic
    fun screen(context: Context, name: String) {}

    fun onForeground(context: Context) {}
}
