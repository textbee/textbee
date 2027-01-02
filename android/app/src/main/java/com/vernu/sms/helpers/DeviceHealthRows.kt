package com.vernu.sms.helpers

import android.Manifest
import java.text.DateFormat
import java.util.Date

enum class HealthStatus { GREEN, AMBER, RED }

enum class HealthAction {
    NONE, GRANT_SMS, GRANT_PHONE_STATE, GRANT_NOTIFICATIONS, OPEN_BATTERY_SETTINGS, TOGGLE_STICKY,
    OPEN_APP_SETTINGS, OPEN_BRAND_BATTERY, SEND_HEARTBEAT, ADD_API_KEY
}

enum class AppPermission { SEND_SMS, RECEIVE_SMS, PHONE_STATE, NOTIFICATIONS }

// Which home screen card shows a missing permission
enum class HomeCard { NONE, RED, AMBER }

// What a home card's button does: ask for these permissions, or open the app settings
sealed class CardAction {
    data class Ask(val permissions: List<String>) : CardAction()
    object OpenSettings : CardAction()
}

data class PermissionItem(
    val permission: AppPermission,
    val title: String,
    val granted: Boolean,
    val status: HealthStatus,
    val detail: String,
    val homeCard: HomeCard,
)

data class HealthRow(
    val id: String,
    val title: String,
    val detail: String,
    val status: HealthStatus,
    val action: HealthAction = HealthAction.NONE,
    val actionLabel: String? = null,
    val countsAsIssue: Boolean = true,
)

data class HealthInputs(
    val snapshot: DeviceHealthSnapshot,
    val ignoringBatteryOptimizations: Boolean?,
    val powerSaveMode: Boolean,
    val deviceIdleMode: Boolean,
    val sendDelaySeconds: Int,
    val lastHeartbeatMs: Long?,
    val nowMs: Long,
    val manufacturer: String,
    val gatewayEnabled: Boolean,
    val periodMinutes: Int,
    val sdkInt: Int = 0,
    val receiveSmsEnabled: Boolean = false,
    // 0 while the key works
    val apiKeyRejectedAtMs: Long = 0L,
    // False in builds without the sticky notification service
    val stickyAvailable: Boolean = true,
    val stickyRunning: Boolean = true,
    // False in builds without push
    val pushInBuild: Boolean = true,
    val delivery: Delivery = Delivery.PUSH,
    // The last token request gave none
    val noPush: Boolean = false,
    // The server said that another install of the app owns this device
    val otherInstall: Boolean = false,
    // Off for a while when the server refused a claim
    val pullEnabled: Boolean = true,
    // 0 when the server wants no fast claims
    val pollIntervalSeconds: Int = 0,
    val batteryPromptEnabled: Boolean = true,
    // The user closed the battery banner, or the server notice that an earlier build showed for it
    val batteryNoticeClosed: Boolean = false,
    val timeText: (Long) -> String = DeviceHealthRows::timeText,
)

// The home screen banner of a phone that gets its messages late or not at all
data class DeliveryBanner(
    val title: String,
    val lines: List<String>,
    // NONE with a label opens Device health
    val action: HealthAction,
    val actionLabel: String?,
    // False: nothing goes out from this phone, so the banner stays
    val closable: Boolean,
    // Closing the banner closes this notice. Null for the banner about late messages without push.
    val noticeId: String? = null,
)

// The checks behind the Device health screen. Pure, so each row is testable.
object DeviceHealthRows {
    private const val MINUTE = 60_000L
    private const val HOUR = 60 * MINUTE

    fun build(i: HealthInputs): List<HealthRow> {
        val rows = ArrayList<HealthRow>()
        val s = i.snapshot

        rows += apiKeyRow(i.apiKeyRejectedAtMs, i.timeText)
        rows += deliveryRow(i)
        rows += permissionItems(s, i.receiveSmsEnabled).map { permissionRow(it, i.sdkInt) }

        rows += when (i.ignoringBatteryOptimizations) {
            true -> HealthRow("battery", "Battery usage", "Unrestricted", HealthStatus.GREEN)
            false -> HealthRow("battery", "Battery usage",
                "Android may pause textbee in the background and hold messages for minutes or hours. Set battery usage to Unrestricted.",
                HealthStatus.AMBER, HealthAction.OPEN_BATTERY_SETTINGS, "Open settings")
            null -> HealthRow("battery", "Battery usage", "Could not read", HealthStatus.AMBER, countsAsIssue = false)
        }

        if (i.stickyAvailable) {
            rows += if (s.stickyNotificationEnabled) {
                HealthRow("sticky", "Sticky notification", "On. A permanent notification tells Android to keep textbee running.", HealthStatus.GREEN)
            } else {
                HealthRow("sticky", "Sticky notification",
                    "Off. Turning it on keeps a permanent notification, which is what tells Android not to shut the app down.",
                    HealthStatus.AMBER, HealthAction.TOGGLE_STICKY, "Turn on")
            }
        }

        val powerNow = listOfNotNull(
            "power saving".takeIf { i.powerSaveMode },
            "idle".takeIf { i.deviceIdleMode },
        )
        rows += if (powerNow.isEmpty()) {
            HealthRow("power", "Power saving right now", "Off", HealthStatus.GREEN, countsAsIssue = false)
        } else {
            HealthRow("power", "Power saving right now",
                "The phone is in ${powerNow.joinToString(" and ")} mode. Current state, not a setting. Messages may wait until the phone wakes.",
                HealthStatus.AMBER, countsAsIssue = false)
        }

        rows += sendDelayRow(i.sendDelaySeconds)
        rows += heartbeatRow(i.lastHeartbeatMs, i.nowMs, i.gatewayEnabled, i.periodMinutes)

        openTips(i)?.let { (brand, tips) ->
            // The Xiaomi steps start on the app info screen, all others on the battery screen
            val onAppInfo = brand == "Xiaomi"
            val row = HealthRow("oem", "Tips for $brand phones", tips, HealthStatus.GREEN,
                if (onAppInfo) HealthAction.OPEN_APP_SETTINGS else HealthAction.OPEN_BRAND_BATTERY,
                if (onAppInfo) "Open app settings" else "Open battery settings", countsAsIssue = false)
            // The home screen sends the user here, so without push the tips come right after the delivery row
            rows.add(if (polls(i)) rows.indexOfFirst { it.id == "delivery" } + 1 else rows.size, row)
        }
        return rows
    }

    // How messages to send reach this phone
    fun deliveryRow(i: HealthInputs): HealthRow {
        fun row(detail: String) = HealthRow("delivery", "Message delivery", detail, HealthStatus.AMBER, countsAsIssue = false)
        fun row(why: Why, status: HealthStatus, counts: Boolean = false) = HealthRow("delivery", "Message delivery",
            why.lines.joinToString("\n\n"), status, why.action, why.label, counts)
        return when {
            cannotSend(i) -> row(stuck(i), HealthStatus.RED, counts = true)
            !i.gatewayEnabled -> row("Gateway is off")
            hasPush(i) -> HealthRow("delivery", "Message delivery", "Push", HealthStatus.GREEN)
            // The connection row already counts as the issue, and below the switch and battery rows do
            i.apiKeyRejectedAtMs > 0L -> row("Paused until you reconnect this device.")
            i.delivery == Delivery.PUSH -> row(pushSilentText(i))
            i.delivery == Delivery.UNKNOWN || !i.pullEnabled ->
                row(NOT_CHECKED_TEXT)
            // Green once nothing is left to set up
            else -> late(i).let { row(it, if (it.action == HealthAction.NONE) HealthStatus.GREEN else HealthStatus.AMBER, serviceStopped(i)) }
        }
    }

    // Why messages are late or do not come, and the one step that helps most
    private data class Why(val lines: List<String>, val action: HealthAction = HealthAction.NONE, val label: String? = null)

    private fun late(i: HealthInputs): Why {
        // No interval is how the server slows phones down
        val canBeFast = i.stickyAvailable && i.pollIntervalSeconds > 0
        val fast = "about every ${intervalText(i.pollIntervalSeconds)}"
        val how = if (onlyFastWhileOpen(i)) openAppText(i) else "textbee checks for new messages about every ${checkEvery(i)}."
        return when {
            serviceStopped(i) -> Why(listOf(how, "The textbee notification is not running, so checks can take longer. Turn it on again."),
                HealthAction.TOGGLE_STICKY, "Turn on")
            canBeFast && !i.snapshot.stickyNotificationEnabled ->
                Why(listOf(how, "Turn on the sticky notification to check $fast also when the app is closed."), HealthAction.TOGGLE_STICKY, "Turn on")
            i.ignoringBatteryOptimizations == false ->
                Why(listOf("$how Android can pause these checks while the phone sleeps.",
                    "Set battery usage to Unrestricted, so messages go out on time."),
                    HealthAction.OPEN_BATTERY_SETTINGS, "Open battery settings")
            else -> Why(listOf(how))
        }
    }

    private fun checkEvery(i: HealthInputs): String =
        if (i.stickyAvailable && i.pollIntervalSeconds > 0 && i.snapshot.stickyNotificationEnabled) intervalText(i.pollIntervalSeconds)
        else everyText(i.periodMinutes)

    // Without the sticky notification the app checks at the server's interval only while a screen is visible
    private fun onlyFastWhileOpen(i: HealthInputs): Boolean =
        i.pollIntervalSeconds > 0 && !(i.stickyAvailable && i.snapshot.stickyNotificationEnabled)

    private fun openAppText(i: HealthInputs): String =
        "textbee checks for new messages about every ${intervalText(i.pollIntervalSeconds)} while the app is open, " +
            "and about every ${everyText(i.periodMinutes)} when it is closed."

    // The server sends nothing to this phone
    private fun stuck(i: HealthInputs): Why =
        if (i.otherInstall) Why(listOf(cannotSendText(i)), HealthAction.ADD_API_KEY, "Reconnect")
        else Why(listOf(cannotSendText(i)))

    private fun serviceStopped(i: HealthInputs): Boolean =
        i.stickyAvailable && i.pollIntervalSeconds > 0 && i.snapshot.stickyNotificationEnabled && !i.stickyRunning

    /**
     * The home screen banner, or null when there is nothing the user can do or another banner says it.
     * [closed]: the user closed the banner of a phone without push.
     * [noticeShown]: the server's notice about another install is on the screen.
     */
    fun deliveryBanner(i: HealthInputs, closed: Boolean, noticeShown: Boolean = false): DeliveryBanner? = when {
        !i.gatewayEnabled || i.apiKeyRejectedAtMs > 0L -> null
        // A moved install can still get its messages for a while, so only when the server sends none
        i.otherInstall && (noticeShown || i.delivery != Delivery.NONE) -> null
        cannotSend(i) -> stuck(i).let {
            DeliveryBanner(STUCK_TITLE, it.lines.map { line -> line.removePrefix("$STUCK_TITLE. ") }, it.action, it.label, closable = false)
        }
        i.delivery == Delivery.PUSH -> batteryBanner(i)
        closed || !polls(i) -> null
        // Opening the app starts the service, so it does not run yet when the home screen first shows
        else -> when (late(i.copy(stickyRunning = true)).action) {
            // One line each: Device health has the full text
            HealthAction.TOGGLE_STICKY -> DeliveryBanner(LATE_TITLE, listOf("Turn on the sticky notification to avoid delays."),
                HealthAction.NONE, "Open Device health", closable = true)
            HealthAction.OPEN_BATTERY_SETTINGS -> DeliveryBanner(LATE_TITLE, listOf("Set battery usage to Unrestricted to avoid delays."),
                HealthAction.OPEN_BATTERY_SETTINGS, "Open battery settings", closable = true)
            // The app cannot read the setting of the brand, so this shows until the user closes it
            else -> openTips(i)?.let {
                DeliveryBanner("One more battery setting", listOf("This phone can still pause textbee."),
                    HealthAction.NONE, "See the steps", closable = true)
            }
        }
    }

    private fun batteryBanner(i: HealthInputs): DeliveryBanner? =
        if (!showsBatteryStep(i) || i.batteryNoticeClosed) null
        else DeliveryBanner("Messages can arrive late",
            listOf("Android can pause textbee while this phone sleeps. Set its battery usage to Unrestricted."),
            HealthAction.OPEN_BATTERY_SETTINGS, "Open battery settings", closable = true, noticeId = Notices.BATTERY_USAGE_ID)

    /** The line under "Gateway enabled". It does not say ready when no SIM can send. */
    fun gatewayDetail(i: HealthInputs, simsCanSend: Boolean = true): String = when {
        !i.gatewayEnabled -> "This phone is not handling messages."
        i.apiKeyRejectedAtMs > 0L -> "This phone is disconnected."
        cannotSend(i) -> "$STUCK_TITLE."
        polls(i) -> late(i.copy(stickyRunning = true)).let {
            if (it.action != HealthAction.NONE) "Connected. $LATE_TITLE."
            else if (onlyFastWhileOpen(i)) "Connected. Checks about every ${intervalText(i.pollIntervalSeconds)} while the app is open."
            else "Connected. Checks about every ${checkEvery(i)}."
        }
        hasPush(i) && simsCanSend -> "This phone is connected and ready."
        // Not known yet, push did not answer, or no SIM can send
        else -> "This phone is connected."
    }

    private fun polls(i: HealthInputs): Boolean =
        i.delivery == Delivery.POLL && i.pullEnabled && !cannotSend(i)

    private const val LATE_TITLE = "Messages can go out late"
    private const val STUCK_TITLE = "This phone cannot get messages to send"

    // The note after setup on a phone without push, null on a phone with push
    fun setupNote(i: HealthInputs): String? {
        if (hasPush(i)) return null
        if (cannotSend(i) && i.delivery != Delivery.OLD_SERVER) return cannotSendText(i)
        if (i.delivery == Delivery.PUSH) return pushSilentText(i)
        // With the gateway off nothing is asked and nothing is sent
        if (!i.gatewayEnabled && !cannotSend(i)) return noPushText(i)
        val slow = "textbee checks for new messages about every ${everyText(i.periodMinutes)}."
        val fast = "about every ${intervalText(i.pollIntervalSeconds)}"
        val text = when {
            i.delivery == Delivery.OLD_SERVER -> cannotSendText(i)
            i.apiKeyRejectedAtMs > 0L -> "textbee checks for new messages again after you reconnect this device."
            i.delivery == Delivery.UNKNOWN || !i.pullEnabled -> "textbee now asks the server how this phone can get messages to send."
            i.pollIntervalSeconds <= 0 -> slow
            !i.stickyAvailable -> openAppText(i)
            !i.snapshot.stickyNotificationEnabled ->
                "${openAppText(i)} Turn on Sticky Notification in Settings to check $fast also when the app is closed."
            i.snapshot.hasPostNotificationsPermission ->
                "textbee checks for new messages $fast. Keep the textbee notification on."
            else -> "textbee checks for new messages $fast."
        }
        // Without push in the build, the text already says all
        return if (i.pushInBuild) "$NO_PUSH_TEXT $text" else text
    }

    /** Android can pause the app, and the server lets the app say so. Decides the battery step of setup. */
    fun showsBatteryStep(i: HealthInputs): Boolean = i.batteryPromptEnabled && i.ignoringBatteryOptimizations == false

    fun asksForBattery(i: HealthInputs): Boolean =
        i.delivery == Delivery.POLL && !cannotSend(i) && i.ignoringBatteryOptimizations == false

    /** The headline of the last setup screen. */
    fun setupHeadline(i: HealthInputs, canSendSms: Boolean): String = when {
        !canSendSms -> "Your phone cannot send SMS yet"
        cannotSend(i) -> "This phone cannot get messages to send yet"
        else -> "You're all set!"
    }

    fun cannotSend(i: HealthInputs): Boolean =
        i.delivery == Delivery.NONE || i.delivery == Delivery.OLD_SERVER || i.otherInstall

    /**
     * This phone gets its messages and may send them, and receives SMS if that is on, so an older app for the
     * same device is not needed.
     */
    fun canReplaceOldApp(i: HealthInputs): Boolean =
        i.snapshot.hasSendSmsPermission && i.gatewayEnabled && i.apiKeyRejectedAtMs <= 0L && !i.otherInstall &&
            (hasPush(i) || i.delivery == Delivery.POLL) &&
            (!i.receiveSmsEnabled || i.snapshot.hasReceiveSmsPermission)

    private fun hasPush(i: HealthInputs): Boolean = i.pushInBuild && i.delivery == Delivery.PUSH && !i.noPush && !i.otherInstall

    fun keySavedText(i: HealthInputs): String? = when {
        i.delivery == Delivery.PUSH -> null
        !i.gatewayEnabled || !i.pushInBuild -> "API key saved. ${noPushText(i)}"
        else -> "API key saved. $NO_PUSH_TEXT textbee checks for new messages."
    }

    private const val NO_PUSH_TEXT = "This phone does not get Google push messages."

    private const val NOT_IN_BUILD_TEXT = "This version of textbee checks the server for new messages."

    private const val PUSH_SILENT_TEXT = "Google push did not answer. textbee tries again."

    private const val NOT_CHECKED_TEXT = "textbee has not checked yet how this phone can get messages. This updates in a few minutes."

    private fun noPushText(i: HealthInputs): String = if (i.pushInBuild) NO_PUSH_TEXT else NOT_IN_BUILD_TEXT

    // The server can still have an old mode for a build without push. The next heartbeat corrects it.
    private fun pushSilentText(i: HealthInputs): String = if (i.pushInBuild) PUSH_SILENT_TEXT else NOT_CHECKED_TEXT

    private fun cannotSendText(i: HealthInputs): String = when {
        i.otherInstall -> "This device is connected in another textbee install. To send from here, connect again."
        i.delivery == Delivery.OLD_SERVER && !i.pushInBuild ->
            "This server is too old for this version of textbee. Update the server."
        i.delivery == Delivery.OLD_SERVER -> "This server does not support phones without Google push yet."
        else -> "This phone cannot get messages to send. Contact support."
    }

    // "minute", "30 seconds", "5 minutes"
    fun intervalText(seconds: Int): String = when {
        seconds < 60 -> "$seconds seconds"
        seconds < 90 -> "minute"
        else -> everyText((seconds + 30) / 60)
    }

    // The one place that decides how each permission shows on the home screen, Device health and the Settings badge
    fun permissionItems(s: DeviceHealthSnapshot, receiveSmsEnabled: Boolean): List<PermissionItem> {
        fun item(permission: AppPermission, title: String, granted: Boolean, status: HealthStatus, detail: String, homeCard: HomeCard) =
            if (granted) PermissionItem(permission, title, true, HealthStatus.GREEN, "Allowed", HomeCard.NONE)
            else PermissionItem(permission, title, false, status, detail, homeCard)
        return listOf(
            item(AppPermission.SEND_SMS, "Send SMS", s.hasSendSmsPermission, HealthStatus.RED,
                "Not allowed. textbee cannot send SMS.", HomeCard.RED),
            if (receiveSmsEnabled) {
                item(AppPermission.RECEIVE_SMS, "Receive SMS", s.hasReceiveSmsPermission, HealthStatus.RED,
                    "Not allowed. textbee cannot receive SMS.", HomeCard.RED)
            } else {
                item(AppPermission.RECEIVE_SMS, "Receive SMS", s.hasReceiveSmsPermission, HealthStatus.AMBER,
                    "Not allowed. Needed only when receive SMS is on.", HomeCard.NONE)
            },
            item(AppPermission.PHONE_STATE, "Phone state", s.hasReadPhoneStatePermission, HealthStatus.AMBER,
                "Not allowed. Needed to choose a SIM and to report which SIM was used.", HomeCard.AMBER),
            item(AppPermission.NOTIFICATIONS, "Notifications", s.hasPostNotificationsPermission, HealthStatus.AMBER,
                "Not allowed. textbee cannot show that it is running, and Android stops it sooner in the background.", HomeCard.NONE),
        )
    }

    fun androidPermission(permission: AppPermission): String = when (permission) {
        AppPermission.SEND_SMS -> Manifest.permission.SEND_SMS
        AppPermission.RECEIVE_SMS -> Manifest.permission.RECEIVE_SMS
        AppPermission.PHONE_STATE -> Manifest.permission.READ_PHONE_STATE
        AppPermission.NOTIFICATIONS -> "android.permission.POST_NOTIFICATIONS"
    }

    // The Android permissions of a home screen card: only the items shown on it
    fun homeRequest(card: HomeCard, items: List<PermissionItem>): List<String> =
        if (card == HomeCard.NONE) emptyList()
        else items.filter { it.homeCard == card }.map { androidPermission(it.permission) }

    // Asks for every permission Android can still ask for; the app settings only when none is left. Null when the card has none.
    fun cardAction(permissions: List<String>, blocked: Set<String>): CardAction? {
        if (permissions.isEmpty()) return null
        val askable = permissions.filter { it !in blocked }
        return if (askable.isEmpty()) CardAction.OpenSettings else CardAction.Ask(askable)
    }

    // Only red permission rows count toward the Settings badge
    fun permissionRow(item: PermissionItem, sdkInt: Int = 0): HealthRow {
        val id = "permission_${item.permission.name.lowercase()}"
        if (item.granted) return HealthRow(id, item.title, item.detail, HealthStatus.GREEN)
        val action = when (item.permission) {
            AppPermission.SEND_SMS, AppPermission.RECEIVE_SMS -> HealthAction.GRANT_SMS
            AppPermission.PHONE_STATE -> HealthAction.GRANT_PHONE_STATE
            AppPermission.NOTIFICATIONS -> HealthAction.GRANT_NOTIFICATIONS
        }
        val restricted = if (item.permission == AppPermission.SEND_SMS && sdkInt >= 35)
            " On Android 15 and newer, allow restricted settings first (App info > menu > Allow restricted settings)." else ""
        return HealthRow(id, item.title, item.detail + restricted, item.status, action, "Allow",
            countsAsIssue = item.status == HealthStatus.RED)
    }

    fun apiKeyRow(rejectedAtMs: Long, timeText: (Long) -> String = ::timeText): HealthRow =
        if (rejectedAtMs <= 0L) {
            HealthRow("api_key", "Connection", "Working", HealthStatus.GREEN)
        } else {
            HealthRow("api_key", "Connection",
                "Disconnected since ${timeText(rejectedAtMs)}. textbee cannot send or receive messages on this device until you reconnect it.",
                HealthStatus.AMBER, HealthAction.ADD_API_KEY, "Reconnect")
        }

    fun timeText(ms: Long): String =
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(ms))

    // The period the job really runs on, when one was applied
    fun healthPeriodMinutes(appliedMinutes: Int?, configuredMinutes: Int): Int =
        appliedMinutes?.takeIf { it > 0 } ?: configuredMinutes

    fun issueCount(rows: List<HealthRow>) = rows.count { it.countsAsIssue && it.status != HealthStatus.GREEN }

    fun sendDelayRow(delaySeconds: Int): HealthRow {
        if (delaySeconds <= 0) {
            return HealthRow("delay", "Send delay", "No gap between messages. Carriers may block a phone that sends too fast.",
                HealthStatus.AMBER, countsAsIssue = false)
        }
        val perMinute = 60 / delaySeconds
        val fiveHundred = 500L * delaySeconds
        val rate = if (perMinute >= 1) "about $perMinute messages a minute" else "less than one message a minute"
        return HealthRow("delay", "Send delay",
            "At $delaySeconds seconds, $rate. 500 recipients takes ${formatDuration(fiveHundred * 1000)}.",
            HealthStatus.GREEN, countsAsIssue = false)
    }

    fun heartbeatRow(
        lastHeartbeatMs: Long?, nowMs: Long, gatewayEnabled: Boolean, periodMinutes: Int,
    ): HealthRow {
        val send = HealthAction.SEND_HEARTBEAT
        if (!gatewayEnabled) {
            return HealthRow("heartbeat", "Heartbeat", "Gateway is off", HealthStatus.AMBER, countsAsIssue = false)
        }
        if (lastHeartbeatMs == null || lastHeartbeatMs <= 0) {
            return HealthRow("heartbeat", "Heartbeat", "Never. Send one to check the connection.",
                HealthStatus.RED, send, "Send heartbeat")
        }
        val age = nowMs - lastHeartbeatMs
        if (age < 0) {
            return HealthRow("heartbeat", "Heartbeat",
                "The last one is dated in the future, so the phone clock changed. The next one clears this.",
                HealthStatus.AMBER, send, "Send heartbeat", countsAsIssue = false)
        }
        val ago = "${formatDuration(age)} ago"
        val period = periodMinutes * MINUTE
        val late = period + 15 * MINUTE
        return when {
            age < late -> HealthRow("heartbeat", "Heartbeat", ago, HealthStatus.GREEN, send, "Send heartbeat")
            // A long period moves the red limit out with it
            age < maxOf(3 * HOUR, 2 * late) -> HealthRow("heartbeat", "Heartbeat", "$ago. Expected every ${everyText(periodMinutes)}.",
                HealthStatus.AMBER, send, "Send heartbeat")
            else -> HealthRow("heartbeat", "Heartbeat",
                "$ago. Android or the phone maker is probably stopping the app in the background.",
                HealthStatus.RED, send, "Send heartbeat")
        }
    }

    // "hour", "2 hours", "90 minutes"
    fun everyText(minutes: Int): String = when {
        minutes == 60 -> "hour"
        minutes > 0 && minutes % 60 == 0 -> "${minutes / 60} hours"
        else -> "$minutes minutes"
    }

    fun formatDuration(ms: Long): String {
        val minutes = ms / MINUTE
        return when {
            ms < MINUTE -> "under a minute"
            minutes < 60 -> "$minutes minute${if (minutes == 1L) "" else "s"}"
            else -> {
                val hours = minutes / 60
                val rest = minutes % 60
                val h = "$hours hour${if (hours == 1L) "" else "s"}"
                if (rest == 0L) h else "$h $rest min"
            }
        }
    }

    // Samsung leaves an app with unrestricted battery usage out of the list that its steps name,
    // so there is nothing left to do
    private fun openTips(i: HealthInputs): Pair<String, String>? =
        oemTips(i.manufacturer)?.takeUnless { (brand, _) -> brand == "Samsung" && i.ignoringBatteryOptimizations == true }

    // Steps from the support playbook, one entry per app killer we get tickets about
    fun oemTips(manufacturer: String): Pair<String, String>? {
        val m = manufacturer.lowercase()
        return when {
            "xiaomi" in m || "redmi" in m || "poco" in m -> "Xiaomi" to
                "Settings > Apps > Manage apps > textbee: turn on Autostart, and under Battery saver choose No restrictions. Then in Security > Boost speed > Lock apps, lock textbee."
            "huawei" in m || "honor" in m -> "Huawei" to
                "Settings > Battery > App launch > textbee: turn off automatic management and allow Auto-launch, Secondary launch and Run in background."
            "samsung" in m -> "Samsung" to
                "Tap Background usage limits, then Never sleeping apps, and add textbee."
            "oppo" in m || "realme" in m -> "OPPO" to
                "Settings > Battery > App battery management > textbee: allow background activity. Also enable Auto-launch under App management."
            "vivo" in m || "iqoo" in m -> "vivo" to
                "Settings > Battery > Background power consumption management: allow textbee. Then in iManager > App manager > Autostart, enable textbee."
            "oneplus" in m -> "OnePlus" to
                "Settings > Battery > Battery optimization > textbee: Don't optimize. Also turn off Advanced optimization and Sleep standby optimization."
            "tecno" in m || "infinix" in m || "itel" in m -> "Tecno and Infinix" to
                "Settings > Battery > App power management: allow textbee. In Phone Master > Auto-start management, enable textbee."
            else -> null
        }
    }
}
