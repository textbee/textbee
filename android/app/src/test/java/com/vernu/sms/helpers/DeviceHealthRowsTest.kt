package com.vernu.sms.helpers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceHealthRowsTest {
    private val now = 10_000_000L
    private val allGood = DeviceHealthSnapshot(
        hasSendSmsPermission = true, hasReceiveSmsPermission = true, hasReadPhoneStatePermission = true,
        hasPostNotificationsPermission = true, stickyNotificationEnabled = true,
    )

    private fun inputs(snapshot: DeviceHealthSnapshot = allGood, battery: Boolean? = true, lastHeartbeat: Long? = now - 60_000) =
        HealthInputs(snapshot, battery, powerSaveMode = false, deviceIdleMode = false, sendDelaySeconds = 5,
            lastHeartbeatMs = lastHeartbeat, nowMs = now, manufacturer = "Google", gatewayEnabled = true,
            periodMinutes = 30)

    @Test
    fun aHealthyPhoneHasNoIssues() {
        val rows = DeviceHealthRows.build(inputs())
        assertEquals(0, DeviceHealthRows.issueCount(rows))
        assertNull(rows.find { it.id == "oem" })
    }

    @Test
    fun theOldAppIsNotNeededOnlyWhileThisPhoneSendsAndGetsMessages() {
        val works = inputs().copy(delivery = Delivery.PUSH, noPush = false)
        assertTrue(DeviceHealthRows.canReplaceOldApp(works))
        assertTrue(DeviceHealthRows.canReplaceOldApp(works.copy(delivery = Delivery.POLL, noPush = true)))
        assertTrue(DeviceHealthRows.canReplaceOldApp(works.copy(receiveSmsEnabled = true)))
        assertTrue(DeviceHealthRows.canReplaceOldApp(works.copy(snapshot = allGood.copy(hasReceiveSmsPermission = false))))
        listOf(
            works.copy(delivery = Delivery.UNKNOWN), works.copy(delivery = Delivery.NONE), works.copy(delivery = Delivery.OLD_SERVER),
            works.copy(noPush = true), works.copy(gatewayEnabled = false), works.copy(otherInstall = true),
            works.copy(apiKeyRejectedAtMs = 1L),
            works.copy(receiveSmsEnabled = true, snapshot = allGood.copy(hasReceiveSmsPermission = false)),
            works.copy(snapshot = allGood.copy(hasSendSmsPermission = false)),
        ).forEach { assertFalse(it.toString(), DeviceHealthRows.canReplaceOldApp(it)) }
    }

    @Test
    fun missingReceiveSmsIsRedOnlyWhileReceiveIsOn() {
        val noReceive = allGood.copy(hasReceiveSmsPermission = false)
        val on = DeviceHealthRows.build(inputs(noReceive).copy(receiveSmsEnabled = true)).first { it.id == "permission_receive_sms" }
        assertEquals(HealthStatus.RED, on.status)
        assertEquals("Not allowed. textbee cannot receive SMS.", on.detail)
        assertEquals(HealthAction.GRANT_SMS, on.action)
        assertTrue(on.countsAsIssue)

        val off = DeviceHealthRows.build(inputs(noReceive)).first { it.id == "permission_receive_sms" }
        assertEquals(HealthStatus.AMBER, off.status)
        assertEquals("Not allowed. Needed only when receive SMS is on.", off.detail)
        assertEquals(HealthAction.GRANT_SMS, off.action)
        assertFalse(off.countsAsIssue)
    }

    @Test
    fun everyPermissionHasItsOwnRow() {
        val rows = DeviceHealthRows.build(inputs())
        listOf("permission_send_sms" to "Send SMS", "permission_receive_sms" to "Receive SMS",
            "permission_phone_state" to "Phone state", "permission_notifications" to "Notifications").forEach { (id, title) ->
            val row = rows.first { it.id == id }
            assertEquals(title, row.title)
            assertEquals("Allowed", row.detail)
            assertEquals(HealthStatus.GREEN, row.status)
            assertEquals(HealthAction.NONE, row.action)
        }
        assertNull(rows.find { it.id == "sms" })
    }

    @Test
    fun eachMissingPermissionHasItsOwnFix() {
        val none = allGood.copy(hasSendSmsPermission = false, hasReceiveSmsPermission = false,
            hasReadPhoneStatePermission = false, hasPostNotificationsPermission = false)
        val rows = DeviceHealthRows.build(inputs(none))
        assertEquals(HealthAction.GRANT_SMS, rows.first { it.id == "permission_send_sms" }.action)
        assertEquals(HealthAction.GRANT_SMS, rows.first { it.id == "permission_receive_sms" }.action)
        assertEquals(HealthAction.GRANT_PHONE_STATE, rows.first { it.id == "permission_phone_state" }.action)
        assertEquals(HealthAction.GRANT_NOTIFICATIONS, rows.first { it.id == "permission_notifications" }.action)
        rows.filter { it.id.startsWith("permission_") }.forEach { assertEquals("Allow", it.actionLabel) }
        // Only Send SMS is red with receive SMS off
        assertEquals(1, DeviceHealthRows.issueCount(rows))
    }

    @Test
    fun missingSendSmsOnAndroid15MentionsRestrictedSettings() {
        val noSend = allGood.copy(hasSendSmsPermission = false)
        val row35 = DeviceHealthRows.build(inputs(noSend).copy(sdkInt = 35)).first { it.id == "permission_send_sms" }
        assertTrue(row35.detail.startsWith("Not allowed. textbee cannot send SMS."))
        assertTrue(row35.detail.contains("restricted settings"))
        assertEquals("Not allowed. textbee cannot send SMS.",
            DeviceHealthRows.build(inputs(noSend).copy(sdkInt = 34)).first { it.id == "permission_send_sms" }.detail)
    }

    // Every combination of the four permissions, with receive SMS on and off
    @Test
    fun permissionItemsCoverEveryCombination() {
        for (mask in 0 until 16) {
            for (receiveOn in listOf(true, false)) {
                val send = mask and 1 != 0
                val receive = mask and 2 != 0
                val phone = mask and 4 != 0
                val notifications = mask and 8 != 0
                val snapshot = allGood.copy(hasSendSmsPermission = send, hasReceiveSmsPermission = receive,
                    hasReadPhoneStatePermission = phone, hasPostNotificationsPermission = notifications)
                val label = "send=$send receive=$receive phone=$phone notifications=$notifications receiveOn=$receiveOn"
                val items = DeviceHealthRows.permissionItems(snapshot, receiveOn)
                assertEquals(label, listOf(AppPermission.SEND_SMS, AppPermission.RECEIVE_SMS, AppPermission.PHONE_STATE,
                    AppPermission.NOTIFICATIONS), items.map { it.permission })

                fun check(item: PermissionItem, granted: Boolean, status: HealthStatus, detail: String, home: HomeCard) {
                    assertEquals(label, granted, item.granted)
                    assertEquals(label, if (granted) HealthStatus.GREEN else status, item.status)
                    assertEquals(label, if (granted) "Allowed" else detail, item.detail)
                    assertEquals(label, if (granted) HomeCard.NONE else home, item.homeCard)
                }
                check(items[0], send, HealthStatus.RED, "Not allowed. textbee cannot send SMS.", HomeCard.RED)
                if (receiveOn) check(items[1], receive, HealthStatus.RED, "Not allowed. textbee cannot receive SMS.", HomeCard.RED)
                else check(items[1], receive, HealthStatus.AMBER, "Not allowed. Needed only when receive SMS is on.", HomeCard.NONE)
                check(items[2], phone, HealthStatus.AMBER,
                    "Not allowed. Needed to choose a SIM and to report which SIM was used.", HomeCard.AMBER)
                check(items[3], notifications, HealthStatus.AMBER,
                    "Not allowed. textbee cannot show that it is running, and Android stops it sooner in the background.", HomeCard.NONE)

                // The badge counts red permission rows only
                val expectedRed = listOf(!send, !receive && receiveOn).count { it }
                val rows = DeviceHealthRows.build(inputs(snapshot).copy(receiveSmsEnabled = receiveOn))
                assertEquals(label, expectedRed, DeviceHealthRows.issueCount(rows))
                assertEquals(label, expectedRed, items.count { it.homeCard == HomeCard.RED })
                assertEquals(label, if (phone) 0 else 1, items.count { it.homeCard == HomeCard.AMBER })
            }
        }
    }

    @Test
    fun aWorkingApiKeyIsGreen() {
        val row = DeviceHealthRows.apiKeyRow(0L)
        assertEquals("Connection", row.title)
        assertEquals("Working", row.detail)
        assertEquals(HealthStatus.GREEN, row.status)
        assertEquals(HealthAction.NONE, row.action)
    }

    @Test
    fun aRejectedApiKeyIsAmberAndCounts() {
        val row = DeviceHealthRows.apiKeyRow(now) { "Nov 12, 2026, 3:04 PM" }
        assertEquals("Connection", row.title)
        assertEquals(HealthStatus.AMBER, row.status)
        assertEquals("Disconnected since Nov 12, 2026, 3:04 PM. textbee cannot send or receive messages on this device until you reconnect it.", row.detail)
        assertEquals(HealthAction.ADD_API_KEY, row.action)
        assertEquals("Reconnect", row.actionLabel)

        val rows = DeviceHealthRows.build(inputs().copy(apiKeyRejectedAtMs = now, timeText = { "then" }))
        assertEquals("Disconnected since then. textbee cannot send or receive messages on this device until you reconnect it.",
            rows.first { it.id == "api_key" }.detail)
        assertEquals(1, DeviceHealthRows.issueCount(rows))
    }

    @Test
    fun batteryAndStickyAreAmberIssues() {
        val rows = DeviceHealthRows.build(inputs(allGood.copy(stickyNotificationEnabled = false), battery = false))
        assertEquals(2, DeviceHealthRows.issueCount(rows))
        assertEquals(HealthAction.OPEN_BATTERY_SETTINGS, rows.first { it.id == "battery" }.action)
        assertEquals(HealthAction.TOGGLE_STICKY, rows.first { it.id == "sticky" }.action)
    }

    @Test
    fun noStickyRowWithoutTheService() {
        val rows = DeviceHealthRows.build(inputs(allGood.copy(stickyNotificationEnabled = false)).copy(stickyAvailable = false))
        assertNull(rows.find { it.id == "sticky" })
        assertEquals(0, DeviceHealthRows.issueCount(rows))
    }

    @Test
    fun sendDelayUsesThePlaybookNumbers() {
        assertEquals(
            "At 5 seconds, about 12 messages a minute. 500 recipients takes 41 minutes.",
            DeviceHealthRows.sendDelayRow(5).detail,
        )
        assertEquals(HealthStatus.AMBER, DeviceHealthRows.sendDelayRow(0).status)
    }

    @Test
    fun heartbeatAgesFromGreenToRed() {
        assertEquals(HealthStatus.GREEN, DeviceHealthRows.heartbeatRow(now - 10 * 60_000, now, true, 30).status)
        assertEquals(HealthStatus.AMBER, DeviceHealthRows.heartbeatRow(now - 2 * 3_600_000, now, true, 30).status)
        assertEquals(HealthStatus.RED, DeviceHealthRows.heartbeatRow(now - 5 * 3_600_000, now, true, 30).status)
        assertEquals(HealthStatus.RED, DeviceHealthRows.heartbeatRow(null, now, true, 30).status)
    }

    @Test
    fun theRowUsesTheAppliedPeriodWhenOneIsStored() {
        assertEquals(15, DeviceHealthRows.healthPeriodMinutes(15, 240))
        assertEquals(240, DeviceHealthRows.healthPeriodMinutes(240, 15))
        assertEquals(60, DeviceHealthRows.healthPeriodMinutes(null, 60))
        assertEquals(60, DeviceHealthRows.healthPeriodMinutes(0, 60))
    }

    @Test
    fun heartbeatLimitsFollowTheJobPeriod() {
        val minute = 60_000L
        val now = 100_000_000_000L
        val atDefault = DeviceHealthRows.heartbeatRow(now - 46 * minute, now, true, 30)
        assertEquals(HealthStatus.AMBER, atDefault.status)
        assertEquals("46 minutes ago. Expected every 30 minutes.", atDefault.detail)
        assertEquals(HealthStatus.GREEN, DeviceHealthRows.heartbeatRow(now - 44 * minute, now, true, 30).status)

        // A one hour period: late after 75 minutes
        assertEquals(HealthStatus.GREEN, DeviceHealthRows.heartbeatRow(now - 74 * minute, now, true, 60).status)
        val hourly = DeviceHealthRows.heartbeatRow(now - 76 * minute, now, true, 60)
        assertEquals(HealthStatus.AMBER, hourly.status)
        assertEquals("1 hour 16 min ago. Expected every hour.", hourly.detail)

        // The longest period: green until 255 minutes, red only after twice that
        assertEquals(HealthStatus.GREEN, DeviceHealthRows.heartbeatRow(now - 254 * minute, now, true, 240).status)
        val slow = DeviceHealthRows.heartbeatRow(now - 256 * minute, now, true, 240)
        assertEquals(HealthStatus.AMBER, slow.status)
        assertEquals("4 hours 16 min ago. Expected every 4 hours.", slow.detail)
        assertEquals(HealthStatus.AMBER, DeviceHealthRows.heartbeatRow(now - 509 * minute, now, true, 240).status)
        assertEquals(HealthStatus.RED, DeviceHealthRows.heartbeatRow(now - 510 * minute, now, true, 240).status)

        assertEquals("hour", DeviceHealthRows.everyText(60))
        assertEquals("15 minutes", DeviceHealthRows.everyText(15))
        assertEquals("30 minutes", DeviceHealthRows.everyText(30))
        assertEquals("90 minutes", DeviceHealthRows.everyText(90))
        assertEquals("2 hours", DeviceHealthRows.everyText(120))
        assertEquals("4 hours", DeviceHealthRows.everyText(240))

        // build() passes the period through
        val rows = DeviceHealthRows.build(inputs(lastHeartbeat = this.now - 50 * minute).copy(periodMinutes = 60))
        assertEquals(HealthStatus.GREEN, rows.first { it.id == "heartbeat" }.status)
    }

    @Test
    fun heartbeatRowOffersAManualSendAndSaysNothingAboutReporting() {
        val never = DeviceHealthRows.heartbeatRow(null, now, true, 30)
        assertEquals("Heartbeat", never.title)
        assertEquals(HealthAction.SEND_HEARTBEAT, never.action)
        assertEquals("Send heartbeat", never.actionLabel)
        assertEquals("Never. Send one to check the connection.", never.detail)

        // the gateway being off is the user's own choice, so no action and no issue
        val off = DeviceHealthRows.heartbeatRow(null, now, false, 30)
        assertEquals(HealthAction.NONE, off.action)
        assertEquals(false, off.countsAsIssue)
    }

    @Test
    fun theStickyServiceStartsOnTheSwitchAloneWithAnyPermissions() {
        for (mask in 0 until 16) {
            val snapshot = allGood.copy(hasSendSmsPermission = mask and 1 != 0, hasReceiveSmsPermission = mask and 2 != 0,
                hasReadPhoneStatePermission = mask and 4 != 0, hasPostNotificationsPermission = mask and 8 != 0)
            assertTrue("mask $mask", DeviceHealth.shouldStartSticky(snapshot.copy(stickyNotificationEnabled = true), true))
            assertFalse("mask $mask", DeviceHealth.shouldStartSticky(snapshot.copy(stickyNotificationEnabled = false), true))
        }
    }

    @Test
    fun theStickyServiceNeverStartsOnADisconnectedPhone() {
        assertFalse(DeviceHealth.shouldStartSticky(allGood.copy(stickyNotificationEnabled = true), false))
        assertFalse(DeviceHealth.shouldStartSticky(allGood.copy(stickyNotificationEnabled = false), false))
    }

    @Test
    fun eachHomeCardAsksOnlyForItsOwnItems() {
        val send = "android.permission.SEND_SMS"
        val receive = "android.permission.RECEIVE_SMS"
        val phone = "android.permission.READ_PHONE_STATE"
        fun request(card: HomeCard, s: DeviceHealthSnapshot, receiveOn: Boolean) =
            DeviceHealthRows.homeRequest(card, DeviceHealthRows.permissionItems(s, receiveOn))

        val none = allGood.copy(hasSendSmsPermission = false, hasReceiveSmsPermission = false,
            hasReadPhoneStatePermission = false, hasPostNotificationsPermission = false)
        assertEquals(listOf(send, receive), request(HomeCard.RED, none, true))
        // Receive SMS off: its permission is not a red item, so it is not asked for
        assertEquals(listOf(send), request(HomeCard.RED, none, false))
        for (receiveOn in listOf(true, false)) {
            assertEquals(listOf(phone), request(HomeCard.AMBER, none, receiveOn))
            assertEquals(emptyList<String>(), request(HomeCard.NONE, none, receiveOn))
            assertEquals(emptyList<String>(), request(HomeCard.RED, allGood, receiveOn))
            assertEquals(emptyList<String>(), request(HomeCard.AMBER, allGood, receiveOn))
        }
        val noReceive = allGood.copy(hasReceiveSmsPermission = false)
        assertEquals(listOf(receive), request(HomeCard.RED, noReceive, true))
        assertEquals(emptyList<String>(), request(HomeCard.RED, noReceive, false))
        assertEquals(listOf(send), request(HomeCard.RED, allGood.copy(hasSendSmsPermission = false), true))
        // Notifications never come from a home card
        val noNotifications = allGood.copy(hasPostNotificationsPermission = false)
        assertEquals(emptyList<String>(), request(HomeCard.RED, noNotifications, true))
        assertEquals(emptyList<String>(), request(HomeCard.AMBER, noNotifications, true))
        assertEquals("android.permission.POST_NOTIFICATIONS", DeviceHealthRows.androidPermission(AppPermission.NOTIFICATIONS))
    }

    @Test
    fun aCardAsksForWhatAndroidCanStillAskForBeforeOpeningSettings() {
        val send = "android.permission.SEND_SMS"
        val receive = "android.permission.RECEIVE_SMS"
        assertNull(DeviceHealthRows.cardAction(emptyList(), emptySet()))
        assertNull(DeviceHealthRows.cardAction(emptyList(), setOf(send)))
        assertEquals(CardAction.Ask(listOf(send, receive)), DeviceHealthRows.cardAction(listOf(send, receive), emptySet()))
        // One blocked: ask for the other first
        assertEquals(CardAction.Ask(listOf(receive)), DeviceHealthRows.cardAction(listOf(send, receive), setOf(send)))
        assertEquals(CardAction.Ask(listOf(send)), DeviceHealthRows.cardAction(listOf(send, receive), setOf(receive)))
        // All blocked: only the app settings can help
        assertEquals(CardAction.OpenSettings, DeviceHealthRows.cardAction(listOf(send, receive), setOf(send, receive)))
        assertEquals(CardAction.OpenSettings, DeviceHealthRows.cardAction(listOf(send), setOf(send, receive)))
    }

    @Test
    fun futureHeartbeatIsNotGreen() {
        assertEquals(HealthStatus.AMBER, DeviceHealthRows.heartbeatRow(now + 60_000, now, true, 30).status)
    }

    @Test
    fun knownPhoneMakersGetTips() {
        val rows = DeviceHealthRows.build(inputs(battery = null).copy(manufacturer = "samsung"))
        val oem = rows.first { it.id == "oem" }
        assertEquals("Tips for Samsung phones", oem.title)
        assertEquals(HealthAction.OPEN_BRAND_BATTERY, oem.action)
        assertEquals("Open battery settings", oem.actionLabel)
        assertEquals(0, DeviceHealthRows.issueCount(rows))
    }

    @Test
    fun theTipsButtonOpensTheScreenWhereTheStepsStart() {
        fun tips(maker: String) = DeviceHealthRows.build(inputs(battery = false).copy(manufacturer = maker)).first { it.id == "oem" }
        assertEquals(HealthAction.OPEN_APP_SETTINGS, tips("Xiaomi").action)
        for (maker in listOf("HUAWEI", "samsung", "OPPO", "vivo", "OnePlus", "TECNO")) {
            assertEquals(maker, HealthAction.OPEN_BRAND_BATTERY, tips(maker).action)
        }
    }

    @Test
    fun durationsReadNaturally() {
        assertEquals("under a minute", DeviceHealthRows.formatDuration(30_000))
        assertEquals("1 minute", DeviceHealthRows.formatDuration(60_000))
        assertEquals("1 hour 30 min", DeviceHealthRows.formatDuration(90 * 60_000))
        assertEquals("2 hours", DeviceHealthRows.formatDuration(120 * 60_000))
    }

    private fun polling(
        delivery: Delivery = Delivery.POLL, sticky: Boolean = true, available: Boolean = true, seconds: Int = 60,
        battery: Boolean? = true,
    ) = inputs(allGood.copy(stickyNotificationEnabled = sticky), battery = battery).copy(delivery = delivery,
        pollIntervalSeconds = seconds, stickyAvailable = available)

    @Test
    fun aPhoneWithPushShowsPushAndNoNote() {
        val row = DeviceHealthRows.deliveryRow(inputs())
        assertEquals("Message delivery", row.title)
        assertEquals("Push", row.detail)
        assertEquals(HealthStatus.GREEN, row.status)
        assertNull(DeviceHealthRows.setupNote(inputs()))
        assertFalse(DeviceHealthRows.asksForBattery(inputs(battery = false)))
        assertEquals("You're all set!", DeviceHealthRows.setupHeadline(inputs(), true))
        assertEquals("Your phone cannot send SMS yet", DeviceHealthRows.setupHeadline(inputs(), false))
        assertNull(DeviceHealthRows.keySavedText(inputs()))
    }

    @Test
    fun aPollingPhoneIsGreenOnlyWhenNothingIsLeftToSetUp() {
        val fast = DeviceHealthRows.deliveryRow(polling())
        assertEquals("$CHECKS minute.", fast.detail)
        assertEquals(HealthStatus.GREEN, fast.status)
        assertEquals(HealthAction.NONE, fast.action)
        assertFalse(fast.countsAsIssue)

        val off = DeviceHealthRows.deliveryRow(polling(sticky = false))
        assertEquals("$CHECKS minute while the app is open, and about every 30 minutes when it is closed." +
            "\n\nTurn on the sticky notification to check about every minute also when the app is closed.", off.detail)
        assertEquals(HealthAction.TOGGLE_STICKY, off.action)

        val stopped = DeviceHealthRows.deliveryRow(polling().copy(stickyRunning = false))
        assertEquals(HealthStatus.AMBER, stopped.status)
        assertTrue(stopped.detail.contains("not running"))
        assertEquals(HealthAction.TOGGLE_STICKY, stopped.action)
        assertTrue(stopped.countsAsIssue)

        val refused = DeviceHealthRows.deliveryRow(polling().copy(apiKeyRejectedAtMs = now))
        assertEquals("Paused until you reconnect this device.", refused.detail)
        assertEquals(HealthStatus.AMBER, refused.status)

        assertEquals("Gateway is off", DeviceHealthRows.deliveryRow(polling().copy(gatewayEnabled = false)).detail)
        assertEquals(HealthStatus.AMBER, DeviceHealthRows.deliveryRow(polling().copy(pullEnabled = false)).status)
    }

    @Test
    fun batteryLimitsAreNamedButCountOnce() {
        val limited = polling(battery = false)
        val row = DeviceHealthRows.deliveryRow(limited)
        assertEquals("$CHECKS minute. Android can pause these checks while the phone sleeps.\n\nSet battery usage to Unrestricted, so messages go out on time.", row.detail)
        assertEquals(HealthStatus.AMBER, row.status)
        assertEquals(HealthAction.OPEN_BATTERY_SETTINGS, row.action)
        assertEquals(1, DeviceHealthRows.issueCount(DeviceHealthRows.build(limited)))
        assertTrue(DeviceHealthRows.asksForBattery(limited))
        assertFalse(DeviceHealthRows.asksForBattery(polling()))
    }

    @Test
    fun aBuildWithoutTheServiceShowsBothIntervals() {
        val phone = polling(sticky = false, available = false)
        val store = DeviceHealthRows.deliveryRow(phone)
        assertEquals("$CHECKS minute while the app is open, and about every 30 minutes when it is closed.", store.detail)
        assertEquals(HealthStatus.GREEN, store.status)
        assertFalse(store.countsAsIssue)
        assertEquals(HealthAction.NONE, store.action)
        assertEquals("Connected. Checks about every minute while the app is open.", DeviceHealthRows.gatewayDetail(phone))
        // The switch means nothing in a build without the service
        val switchedOn = polling(sticky = true, available = false)
        assertEquals(store.detail, DeviceHealthRows.deliveryRow(switchedOn).detail)
        assertEquals(DeviceHealthRows.gatewayDetail(phone), DeviceHealthRows.gatewayDetail(switchedOn))
        // Without an interval from the server only the timer is left
        val slow = phone.copy(pollIntervalSeconds = 0)
        assertEquals("$CHECKS 30 minutes.", DeviceHealthRows.deliveryRow(slow).detail)
        assertEquals("Connected. Checks about every 30 minutes.", DeviceHealthRows.gatewayDetail(slow))
    }

    @Test
    fun aServerThatDoesNotSendIsRedAndNeverAllSet() {
        val texts = mapOf(
            Delivery.OLD_SERVER to "This server does not support phones without Google push yet.",
            Delivery.NONE to "This phone cannot get messages to send. Contact support.",
        )
        for ((delivery, text) in texts) {
            val i = polling(delivery)
            val row = DeviceHealthRows.deliveryRow(i)
            assertEquals(text, row.detail)
            assertEquals(HealthStatus.RED, row.status)
            assertTrue(row.countsAsIssue)
            assertTrue(DeviceHealthRows.setupNote(i)!!.endsWith(text))
            assertEquals("This phone cannot get messages to send yet", DeviceHealthRows.setupHeadline(i, true))
        }
        val unknown = DeviceHealthRows.deliveryRow(polling(Delivery.UNKNOWN))
        assertEquals(HealthStatus.AMBER, unknown.status)
        assertFalse(unknown.countsAsIssue)
    }

    // Most phones without push have no Google Play services at all, so no text asks for it
    @Test
    fun noTextAsksForPlayServices() {
        for (delivery in Delivery.values()) for (battery in listOf(true, false)) for (sticky in listOf(true, false)) {
            val i = polling(delivery, sticky = sticky, battery = battery).copy(noPush = true)
            val texts = listOfNotNull(DeviceHealthRows.deliveryRow(i).detail, DeviceHealthRows.setupNote(i), DeviceHealthRows.gatewayDetail(i),
                DeviceHealthRows.keySavedText(i)) + DeviceHealthRows.deliveryBanner(i, closed = false)?.lines.orEmpty()
            texts.forEach { assertFalse(it, it.contains("Play services")) }
        }
    }

    @Test
    fun theSetupNoteFitsTheBuildAndTheSwitch() {
        val start = "This phone does not get Google push messages. textbee checks for new messages about every"
        assertEquals("$start minute. Keep the textbee notification on.", DeviceHealthRows.setupNote(polling()))
        val noNotifications = polling().let { it.copy(snapshot = it.snapshot.copy(hasPostNotificationsPermission = false)) }
        assertEquals("$start minute.", DeviceHealthRows.setupNote(noNotifications))
        assertEquals("$start minute while the app is open, and about every 30 minutes when it is closed.",
            DeviceHealthRows.setupNote(polling(sticky = false, available = false)))
        assertEquals("$start 30 minutes.", DeviceHealthRows.setupNote(polling(sticky = false, available = false, seconds = 0)))
        assertEquals("$start minute while the app is open, and about every 30 minutes when it is closed." +
            " Turn on Sticky Notification in Settings to check about every minute also when the app is closed.",
            DeviceHealthRows.setupNote(polling(sticky = false)))
        assertEquals("This phone does not get Google push messages. textbee now asks the server how this phone can get messages to send.",
            DeviceHealthRows.setupNote(polling(Delivery.UNKNOWN)))
        assertEquals("This phone does not get Google push messages. textbee checks for new messages again after you reconnect this device.",
            DeviceHealthRows.setupNote(polling().copy(apiKeyRejectedAtMs = now)))
        // The server refused a check for now, so no interval is promised
        assertFalse(DeviceHealthRows.setupNote(polling().copy(pullEnabled = false))!!.contains("every"))
    }

    @Test
    fun aBuildWithoutPushSaysEachThingOnce() {
        fun noPushBuild(i: HealthInputs) = i.copy(pushInBuild = false, noPush = true)
        val checks = "textbee checks for new messages about every"
        assertEquals("$checks minute. Keep the textbee notification on.", DeviceHealthRows.setupNote(noPushBuild(polling())))
        assertEquals("$checks minute while the app is open, and about every 30 minutes when it is closed." +
            " Turn on Sticky Notification in Settings to check about every minute also when the app is closed.",
            DeviceHealthRows.setupNote(noPushBuild(polling(sticky = false))))
        assertEquals("textbee now asks the server how this phone can get messages to send.",
            DeviceHealthRows.setupNote(noPushBuild(polling(Delivery.UNKNOWN))))
        assertEquals("This server is too old for this version of textbee. Update the server.",
            DeviceHealthRows.setupNote(noPushBuild(polling(Delivery.OLD_SERVER))))

        val saved = "This version of textbee checks the server for new messages."
        val off = noPushBuild(polling()).copy(gatewayEnabled = false)
        assertEquals(saved, DeviceHealthRows.setupNote(off))
        assertEquals("API key saved. $saved", DeviceHealthRows.keySavedText(off))
        assertEquals("API key saved. $saved", DeviceHealthRows.keySavedText(noPushBuild(polling())))
    }

    @Test
    fun aBuildWithoutPushNeverMentionsPushOrGoogle() {
        for (delivery in Delivery.values()) for (gateway in listOf(true, false)) for (noPush in listOf(true, false)) {
            val i = polling(delivery).copy(pushInBuild = false, noPush = noPush, gatewayEnabled = gateway)
            val texts = listOfNotNull(DeviceHealthRows.deliveryRow(i).detail, DeviceHealthRows.setupNote(i),
                DeviceHealthRows.gatewayDetail(i), DeviceHealthRows.keySavedText(i))
            texts.forEach { assertFalse(it, it.contains("push", ignoreCase = true) || it.contains("Google")) }
        }
    }

    @Test
    fun pushThatDidNotAnswerIsAmber() {
        val silent = inputs().copy(delivery = Delivery.PUSH, noPush = true)
        val row = DeviceHealthRows.deliveryRow(silent)
        assertEquals("Google push did not answer. textbee tries again.", row.detail)
        assertEquals(HealthStatus.AMBER, row.status)
        assertEquals(row.detail, DeviceHealthRows.setupNote(silent))
    }

    @Test
    fun anInstallThatDoesNotOwnTheDeviceIsNeverGreen() {
        val text = "This device is connected in another textbee install. To send from here, connect again."
        for (i in listOf(
            polling(Delivery.NONE).copy(otherInstall = true), polling(seconds = 0).copy(otherInstall = true),
            inputs().copy(otherInstall = true),
        )) {
            val row = DeviceHealthRows.deliveryRow(i)
            assertEquals(text, row.detail)
            assertEquals(HealthStatus.RED, row.status)
            assertEquals(text, DeviceHealthRows.setupNote(i))
            assertEquals("This phone cannot get messages to send yet", DeviceHealthRows.setupHeadline(i, true))
        }
    }

    // The server leaves the interval out to slow phones down
    @Test
    fun pollWithoutAnIntervalIsANormalState() {
        for (available in listOf(true, false)) {
            val slow = polling(seconds = 0, available = available)
            val row = DeviceHealthRows.deliveryRow(slow)
            assertEquals("$CHECKS 30 minutes.", row.detail)
            assertEquals(HealthStatus.GREEN, row.status)
            assertEquals(HealthAction.NONE, row.action)
            assertFalse(row.countsAsIssue)
            assertEquals("This phone does not get Google push messages. textbee checks for new messages about every 30 minutes.",
                DeviceHealthRows.setupNote(slow))
            assertEquals("You're all set!", DeviceHealthRows.setupHeadline(slow, true))
        }
    }

    @Test
    fun withTheGatewayOffNothingIsPromised() {
        for (delivery in listOf(Delivery.POLL, Delivery.UNKNOWN)) {
            val off = polling(delivery).copy(gatewayEnabled = false)
            assertEquals("This phone does not get Google push messages.", DeviceHealthRows.setupNote(off))
            assertEquals("API key saved. This phone does not get Google push messages.", DeviceHealthRows.keySavedText(off))
        }
        assertEquals("API key saved. This phone does not get Google push messages. textbee checks for new messages.",
            DeviceHealthRows.keySavedText(polling()))
    }

    @Test
    fun theHomeBannerAsksForTheBatterySetting() {
        val limited = polling(battery = false)
        val banner = DeviceHealthRows.deliveryBanner(limited, closed = false)!!
        assertEquals("Messages can go out late", banner.title)
        assertEquals(listOf("Set battery usage to Unrestricted to avoid delays."), banner.lines)
        assertEquals(HealthAction.OPEN_BATTERY_SETTINGS, banner.action)
        assertTrue(banner.closable)
        assertEquals("Connected. Messages can go out late.", DeviceHealthRows.gatewayDetail(limited))
        assertNull(DeviceHealthRows.deliveryBanner(limited, closed = true))
    }

    @Test
    fun aBrandWithItsOwnBatterySettingGetsASecondStep() {
        val huawei = polling().copy(manufacturer = "HUAWEI")
        // The Android setting first
        assertEquals(HealthAction.OPEN_BATTERY_SETTINGS,
            DeviceHealthRows.deliveryBanner(huawei.copy(ignoringBatteryOptimizations = false), closed = false)!!.action)
        val second = DeviceHealthRows.deliveryBanner(huawei, closed = false)!!
        assertEquals("One more battery setting", second.title)
        assertEquals("See the steps", second.actionLabel)
        assertTrue(second.closable)
        assertNull(DeviceHealthRows.deliveryBanner(huawei, closed = true))
        // The tips are right there, and stay last on a phone with push
        val ids = DeviceHealthRows.build(huawei).map { it.id }
        assertEquals(ids.indexOf("delivery") + 1, ids.indexOf("oem"))
        assertEquals("oem", DeviceHealthRows.build(inputs().copy(manufacturer = "HUAWEI")).last().id)
        assertNull(DeviceHealthRows.deliveryBanner(inputs().copy(manufacturer = "HUAWEI"), closed = false))
    }

    @Test
    fun samsungNeedsNoSecondStep() {
        val samsung = polling().copy(manufacturer = "samsung")
        assertNull(DeviceHealthRows.deliveryBanner(samsung, closed = false))
        assertNull(DeviceHealthRows.build(samsung).find { it.id == "oem" })
        assertEquals(HealthAction.OPEN_BATTERY_SETTINGS,
            DeviceHealthRows.deliveryBanner(samsung.copy(ignoringBatteryOptimizations = false), closed = false)!!.action)
    }

    @Test
    fun theHomeBannerGoesOnceTheBatterySettingIsRight() {
        assertNull(DeviceHealthRows.deliveryBanner(polling(), closed = false))
        assertEquals("Connected. Checks about every minute.", DeviceHealthRows.gatewayDetail(polling()))
        // The service starts with the app, so the home screen never says it is not running
        assertNull(DeviceHealthRows.deliveryBanner(polling().copy(stickyRunning = false), closed = false))
        assertEquals("Open Device health", DeviceHealthRows.deliveryBanner(polling(sticky = false), closed = false)!!.actionLabel)
    }

    @Test
    fun aPhoneWithPushSeesOnlyTheBatteryBanner() {
        for (battery in listOf(true, false, null)) for (sticky in listOf(true, false)) for (brand in listOf("Google", "HUAWEI", "samsung")) {
            val push = inputs(allGood.copy(stickyNotificationEnabled = sticky), battery = battery)
                .copy(manufacturer = brand, stickyRunning = false, pollIntervalSeconds = 60)
            assertEquals("Messages can arrive late".takeIf { battery == false }, DeviceHealthRows.deliveryBanner(push, closed = false)?.title)
            assertEquals("This phone is connected and ready.", DeviceHealthRows.gatewayDetail(push))
            assertEquals("Push", DeviceHealthRows.deliveryRow(push).detail)
            assertEquals(HealthStatus.GREEN, DeviceHealthRows.deliveryRow(push).status)
            assertNull(DeviceHealthRows.setupNote(push))
            assertFalse(DeviceHealthRows.asksForBattery(push))
        }
    }

    @Test
    fun aRestrictedPhoneWithPushGetsTheBatteryBanner() {
        for (i in listOf(inputs(battery = false), inputs(battery = false).copy(noPush = true))) {
            val banner = DeviceHealthRows.deliveryBanner(i, closed = false)!!
            assertEquals("Messages can arrive late", banner.title)
            assertEquals(listOf("Android can pause textbee while this phone sleeps. Set its battery usage to Unrestricted."), banner.lines)
            assertEquals(HealthAction.OPEN_BATTERY_SETTINGS, banner.action)
            assertEquals("Open battery settings", banner.actionLabel)
            assertTrue(banner.closable)
            assertEquals("battery-usage", banner.noticeId)
        }
    }

    @Test
    fun theBatteryBannerOfAPhoneWithPushStaysAway() {
        val limited = inputs(battery = false)
        for (i in listOf(
            limited.copy(ignoringBatteryOptimizations = true), limited.copy(ignoringBatteryOptimizations = null),
            limited.copy(batteryNoticeClosed = true), limited.copy(batteryPromptEnabled = false),
            limited.copy(gatewayEnabled = false), limited.copy(apiKeyRejectedAtMs = now), limited.copy(otherInstall = true),
        )) assertNull(i.toString(), DeviceHealthRows.deliveryBanner(i, closed = false))
        // The closed mark of phones without push is cleared often, so it says nothing here
        assertEquals("battery-usage", DeviceHealthRows.deliveryBanner(limited, closed = true)!!.noticeId)
    }

    @Test
    fun theBannerWithoutPushIgnoresTheBatteryNoticeAndTheSwitch() {
        val limited = polling(battery = false)
        val banner = DeviceHealthRows.deliveryBanner(limited, closed = false)!!
        assertNull(banner.noticeId)
        assertEquals(banner, DeviceHealthRows.deliveryBanner(
            limited.copy(batteryNoticeClosed = true, batteryPromptEnabled = false), closed = false))
    }

    @Test
    fun setupHasABatteryStepOnlyWhileTheAppIsRestricted() {
        for (i in listOf(inputs(battery = false), polling(battery = false), polling(Delivery.UNKNOWN, battery = false))) {
            assertTrue(DeviceHealthRows.showsBatteryStep(i))
            // A banner the user closed earlier does not skip the step
            assertTrue(DeviceHealthRows.showsBatteryStep(i.copy(batteryNoticeClosed = true)))
            assertFalse(DeviceHealthRows.showsBatteryStep(i.copy(batteryPromptEnabled = false)))
            assertFalse(DeviceHealthRows.showsBatteryStep(i.copy(ignoringBatteryOptimizations = true)))
            assertFalse(DeviceHealthRows.showsBatteryStep(i.copy(ignoringBatteryOptimizations = null)))
        }
    }

    @Test
    fun withTheGatewayOffTheDeliveryRowSaysSo() {
        assertEquals("Gateway is off", DeviceHealthRows.deliveryRow(inputs().copy(gatewayEnabled = false)).detail)
    }

    // It sits above everything else on the home screen
    @Test
    fun theHomeBannerIsOneShortLine() {
        for (sticky in listOf(true, false)) for (battery in listOf(true, false)) {
            val i = polling(sticky = sticky, battery = battery).copy(manufacturer = "HUAWEI")
            val banner = DeviceHealthRows.deliveryBanner(i, closed = false)!!
            assertEquals(1, banner.lines.size)
            assertTrue(banner.lines.first(), banner.lines.first().length <= 52)
        }
    }

    @Test
    fun theHomeBannerStaysAwayWhenItIsNotTheReason() {
        for (i in listOf(
            inputs(), inputs().copy(noPush = true), polling(battery = false).copy(gatewayEnabled = false), polling(battery = false).copy(apiKeyRejectedAtMs = now),
            polling(battery = false).copy(otherInstall = true), polling(Delivery.UNKNOWN, battery = false),
            polling(battery = false).copy(pullEnabled = false),
        )) assertNull(DeviceHealthRows.deliveryBanner(i, closed = false))
        assertEquals("This phone is connected and ready.", DeviceHealthRows.gatewayDetail(inputs()))
        assertEquals("This phone is connected.", DeviceHealthRows.gatewayDetail(inputs(), simsCanSend = false))
        assertEquals("This phone is not handling messages.", DeviceHealthRows.gatewayDetail(polling().copy(gatewayEnabled = false)))
    }

    @Test
    fun anotherInstallShowsReconnectOnceItsNoticeIsClosed() {
        val refused = polling(Delivery.NONE).copy(otherInstall = true, pullEnabled = false)
        assertNull(DeviceHealthRows.deliveryBanner(refused, closed = false, noticeShown = true))
        val banner = DeviceHealthRows.deliveryBanner(refused, closed = false, noticeShown = false)!!
        assertEquals("Reconnect", banner.actionLabel)
        assertEquals(HealthAction.ADD_API_KEY, banner.action)
        assertFalse(banner.closable)
    }

    @Test
    fun theGatewayLineNeverSaysReadyWithoutPush() {
        for (i in listOf(polling(Delivery.UNKNOWN), polling().copy(pullEnabled = false), inputs().copy(noPush = true)))
            assertEquals("This phone is connected.", DeviceHealthRows.gatewayDetail(i))
        assertEquals("This phone is disconnected.", DeviceHealthRows.gatewayDetail(polling().copy(apiKeyRejectedAtMs = now)))
    }

    @Test
    fun aPhoneThatGetsNoMessagesKeepsItsBanner() {
        for (delivery in listOf(Delivery.NONE, Delivery.OLD_SERVER)) {
            val banner = DeviceHealthRows.deliveryBanner(polling(delivery), closed = true)!!
            assertEquals("This phone cannot get messages to send", banner.title)
            assertFalse(banner.closable)
            // The title is not said twice
            banner.lines.forEach { assertFalse(it, it.contains(banner.title)) }
            assertNull(banner.actionLabel)
            assertEquals("This phone cannot get messages to send.", DeviceHealthRows.gatewayDetail(polling(delivery)))
        }
    }

    @Test
    fun intervalsReadNaturally() {
        assertEquals("30 seconds", DeviceHealthRows.intervalText(30))
        assertEquals("minute", DeviceHealthRows.intervalText(60))
        assertEquals("2 minutes", DeviceHealthRows.intervalText(90))
        assertEquals("15 minutes", DeviceHealthRows.intervalText(900))
    }

    private companion object {
        const val CHECKS = "textbee checks for new messages about every"
    }
}
