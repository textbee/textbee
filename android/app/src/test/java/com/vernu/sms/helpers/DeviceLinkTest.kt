package com.vernu.sms.helpers

import com.vernu.sms.AppConstants
import com.vernu.sms.helpers.DeviceLink.CreateResult
import com.vernu.sms.helpers.DeviceLink.FinishStep
import com.vernu.sms.helpers.DeviceLink.PollStep
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceLinkTest {
    private val createAnswer = """{"data":{"displayCode":"K7QX-2M9P","linkUrl":"https://app.textbee.dev/link-device?code=K7QX-2M9P","manualUrl":"app.textbee.dev/link-device","pollToken":"${"t".repeat(43)}","expiresAt":"2026-11-26T12:10:00.000Z","pollIntervalSeconds":3,"autoOpenBrowser":false}}"""
    private val approvedAnswer = """{"data":{"status":"approved","apiKey":"txb_aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hL","deviceId":"665f1c2ab3d4e5f6a7b8c9d0","deviceName":"Pixel 8","accountEmail":"jane@example.com","reconnected":false,"enable":true}}"""

    private fun ready(body: String): DeviceLink.LinkRequest =
        (DeviceLink.createResult(201, body) as CreateResult.Ready).request

    // Create

    @Test
    fun theCreateAnswerIsRead() {
        val request = ready(createAnswer)
        assertEquals("K7QX-2M9P", request.displayCode)
        assertEquals("https://app.textbee.dev/link-device?code=K7QX-2M9P", request.linkUrl)
        assertEquals("app.textbee.dev/link-device", request.manualUrl)
        assertEquals(43, request.pollToken.length)
        assertEquals(3.0, request.pollSeconds!!, 0.0)
        assertFalse(request.autoOpenBrowser)
    }

    @Test
    fun theBrowserOpensByItselfOnlyWhenTheServerSaysTrue() {
        assertFalse(ready(createAnswer.replace(",\"autoOpenBrowser\":false", "")).autoOpenBrowser)
        assertFalse(ready(createAnswer.replace("\"autoOpenBrowser\":false", "\"autoOpenBrowser\":null")).autoOpenBrowser)
        assertFalse(ready(createAnswer.replace("\"autoOpenBrowser\":false", "\"autoOpenBrowser\":\"yes\"")).autoOpenBrowser)
        assertTrue(ready(createAnswer.replace("\"autoOpenBrowser\":false", "\"autoOpenBrowser\":true")).autoOpenBrowser)
    }

    @Test
    fun missingAddressesFallBackOrAreLeftOut() {
        val request = ready("""{"data":{"displayCode":"K7QX-2M9P","pollToken":"abc"}}""")
        assertEquals(DeviceLink.FALLBACK_MANUAL_URL, request.manualUrl)
        assertNull(request.linkUrl)
        assertNull(request.pollSeconds)
    }

    @Test
    fun aLinkThatIsNotHttpsIsNeverKept() {
        val request = ready(createAnswer.replace("https://app.textbee.dev", "http://app.textbee.dev"))
        assertNull(request.linkUrl)
    }

    @Test
    fun aFieldOfAnotherTypeDoesNotBreakTheAnswer() {
        val request = ready(createAnswer.replace("\"pollIntervalSeconds\":3", "\"pollIntervalSeconds\":{\"a\":1}"))
        assertNull(request.pollSeconds)
        assertEquals("K7QX-2M9P", request.displayCode)
    }

    @Test
    fun aServerWithoutSignInOpensTheApiKeyTabs() {
        val nestNotFound = """{"message":"Cannot POST /api/v1/auth/device-links","error":"Not Found","statusCode":404}"""
        assertEquals(CreateResult.UseApiKey(DeviceLink.UNAVAILABLE), DeviceLink.createResult(404, nestNotFound))
        assertEquals(CreateResult.UseApiKey(DeviceLink.UNAVAILABLE), DeviceLink.createResult(500, """{"message":"Internal server error"}"""))
        assertEquals(CreateResult.UseApiKey(DeviceLink.UNAVAILABLE), DeviceLink.createResult(502, "<html>Bad gateway</html>"))
    }

    @Test
    fun theServerTextIsShownWhenSignInIsOff() {
        val text = "Sign-in is not available right now. Use an API key instead."
        val off = """{"error":"$text","code":"DEVICE_LINKS_OFF"}"""
        val busy = """{"error":"$text","code":"DEVICE_LINKS_BUSY"}"""
        assertEquals(CreateResult.UseApiKey(text), DeviceLink.createResult(503, off))
        assertEquals(CreateResult.UseApiKey(text), DeviceLink.createResult(503, busy))
        assertEquals(CreateResult.UseApiKey("Invalid phone details."), DeviceLink.createResult(400, """{"error":"Invalid phone details."}"""))
    }

    @Test
    fun aCreateAnswerWithoutCodeOrTokenOpensTheApiKeyTabs() {
        assertEquals(CreateResult.UseApiKey(DeviceLink.UNAVAILABLE), DeviceLink.createResult(201, """{"data":{"displayCode":"K7QX-2M9P"}}"""))
        assertEquals(CreateResult.UseApiKey(DeviceLink.UNAVAILABLE), DeviceLink.createResult(200, "not json"))
        assertEquals(CreateResult.UseApiKey(DeviceLink.UNAVAILABLE), DeviceLink.createResult(201, null))
    }

    @Test
    fun tooManyRequestsAndNoConnectionCanBeTriedAgain() {
        assertEquals(CreateResult.Failed("Slow down."), DeviceLink.createResult(429, """{"error":"Slow down."}"""))
        assertEquals(CreateResult.Failed(DeviceLink.TOO_MANY), DeviceLink.createResult(429, null))
        val throttled = """{"statusCode":429,"message":"ThrottlerException: Too Many Requests"}"""
        assertEquals(CreateResult.Failed(DeviceLink.TOO_MANY), DeviceLink.createResult(429, throttled))
        assertEquals(CreateResult.Failed(DeviceLink.NO_CONNECTION), DeviceLink.createResult(null, null))
    }

    // Poll

    @Test
    fun pendingKeepsWaitingWithTheServerInterval() {
        val result = DeviceLink.pollResult(200, """{"data":{"status":"pending","pollIntervalSeconds":5}}""")
        assertEquals(PollStep.WAIT, result.step)
        assertEquals(5.0, result.pollSeconds!!, 0.0)
    }

    @Test
    fun networkErrorsAndServerErrorsKeepWaiting() {
        assertEquals(PollStep.WAIT, DeviceLink.pollResult(null, null).step)
        assertEquals(PollStep.WAIT, DeviceLink.pollResult(500, null).step)
        assertEquals(PollStep.WAIT, DeviceLink.pollResult(503, """{"error":"busy"}""").step)
    }

    @Test
    fun tooManyPollsSlowDown() {
        assertEquals(PollStep.SLOW_DOWN, DeviceLink.pollResult(429, null).step)
    }

    @Test
    fun anUnknownRequestStartsAgain() {
        val result = DeviceLink.pollResult(404, """{"error":"This sign-in request was not found. Start again."}""")
        assertEquals(PollStep.RESTART, result.step)
        assertEquals("This sign-in request was not found. Start again.", result.message)
        assertEquals(DeviceLink.NOT_FOUND, DeviceLink.pollResult(404, null).message)
    }

    @Test
    fun unauthorizedAndForbiddenStop() {
        assertEquals(PollStep.STOP, DeviceLink.pollResult(401, null).step)
        assertEquals(DeviceLink.UNEXPECTED, DeviceLink.pollResult(401, null).message)
        assertEquals("No.", DeviceLink.pollResult(403, """{"error":"No."}""").message)
        assertEquals(PollStep.STOP, DeviceLink.pollResult(418, null).step)
    }

    @Test
    fun deniedAndExpiredShowTheServerText() {
        val denied = DeviceLink.pollResult(200, """{"data":{"status":"denied","message":"Cancelled in the browser."}}""")
        assertEquals(PollStep.DENIED, denied.step)
        assertEquals("Cancelled in the browser.", denied.message)
        assertEquals(DeviceLink.DENIED, DeviceLink.pollResult(200, """{"data":{"status":"denied"}}""").message)
        val expired = DeviceLink.pollResult(200, """{"data":{"status":"expired"}}""")
        assertEquals(PollStep.EXPIRED, expired.step)
        assertEquals(DeviceLink.EXPIRED, expired.message)
    }

    @Test
    fun anUnknownStatusStopsWithTheServerText() {
        val result = DeviceLink.pollResult(200, """{"data":{"status":"paused","message":"Ask support."}}""")
        assertEquals(PollStep.STOP, result.step)
        assertEquals("Ask support.", result.message)
        assertEquals(DeviceLink.UNEXPECTED, DeviceLink.pollResult(200, """{"data":{}}""").message)
        assertEquals(PollStep.STOP, DeviceLink.pollResult(200, "{}").step)
    }

    @Test
    fun theApprovedAnswerIsRead() {
        val result = DeviceLink.pollResult(200, approvedAnswer)
        assertEquals(PollStep.APPROVED, result.step)
        val approved = result.approved!!
        assertEquals("txb_aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hL", approved.apiKey)
        assertEquals("665f1c2ab3d4e5f6a7b8c9d0", approved.deviceId)
        assertEquals("Pixel 8", approved.deviceName)
        assertEquals("jane@example.com", approved.accountLabel)
        assertFalse(approved.reconnected)
        assertTrue(approved.enable)
    }

    @Test
    fun theReceiveSmsSuggestionIsRead() {
        val answer = approvedAnswer.replace(",\"enable\":true", ",\"enable\":true,\"suggestReceiveSms\":true")
        assertTrue(DeviceLink.pollResult(200, answer).approved!!.suggestReceiveSms)
    }

    @Test
    fun aMissingOrOddReceiveSmsSuggestionMeansNo() {
        assertFalse(DeviceLink.pollResult(200, approvedAnswer).approved!!.suggestReceiveSms)
        listOf("false", "\"true\"", "1", "null", "{}").forEach { value ->
            val answer = approvedAnswer.replace(",\"enable\":true", ",\"enable\":true,\"suggestReceiveSms\":$value")
            val approved = DeviceLink.pollResult(200, answer).approved!!
            assertFalse(value, approved.suggestReceiveSms)
            // One odd field leaves the rest of the answer usable
            assertTrue(approved.enable)
        }
    }

    @Test
    fun aMissingEnableNeverTurnsTheDeviceOn() {
        val result = DeviceLink.pollResult(200, approvedAnswer.replace(",\"enable\":true", ""))
        assertFalse(result.approved!!.enable)
    }

    @Test
    fun anApprovedAnswerWithoutAUsableKeyOrDeviceStops() {
        assertEquals(PollStep.STOP, DeviceLink.pollResult(200, approvedAnswer.replace("txb_aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hL", "")).step)
        assertEquals(PollStep.STOP, DeviceLink.pollResult(200, approvedAnswer.replace("txb_aB3dE6", "txb aB3dE6")).step)
        assertEquals(PollStep.STOP, DeviceLink.pollResult(200, approvedAnswer.replace("665f1c2ab3d4e5f6a7b8c9d0", "../devices")).step)
        assertEquals(DeviceLink.UNEXPECTED, DeviceLink.pollResult(200, approvedAnswer.replace("\"deviceId\":\"665f1c2ab3d4e5f6a7b8c9d0\",", "")).message)
    }

    // Poll interval

    @Test
    fun theIntervalIsTheServerValueWithinItsLimits() {
        assertEquals(3_000L, DeviceLink.pollDelayMs(null))
        assertEquals(5_000L, DeviceLink.pollDelayMs(5.0))
        assertEquals(2_500L, DeviceLink.pollDelayMs(2.5))
        assertEquals(2_000L, DeviceLink.pollDelayMs(0.0))
        assertEquals(2_000L, DeviceLink.pollDelayMs(-4.0))
        assertEquals(30_000L, DeviceLink.pollDelayMs(600.0))
        assertEquals(3_000L, DeviceLink.pollDelayMs(Double.NaN))
    }

    @Test
    fun slowingDownDoublesTheInterval() {
        assertEquals(6_000L, DeviceLink.pollDelayMs(null, slowDown = true))
        assertEquals(60_000L, DeviceLink.pollDelayMs(30.0, slowDown = true))
        assertEquals(4_000L, DeviceLink.pollDelayMs(1.0, slowDown = true))
    }

    @Test
    fun theWaitEndsAfter45Minutes() {
        val start = 1_000_000_000L
        assertFalse(DeviceLink.waitTimeUp(start, start))
        assertFalse(DeviceLink.waitTimeUp(start, start + 45 * 60_000L - 1))
        assertTrue(DeviceLink.waitTimeUp(start, start + 45 * 60_000L))
        // A clock set far back ends the wait, a small correction does not
        assertFalse(DeviceLink.waitTimeUp(start, start - 30_000L))
        assertTrue(DeviceLink.waitTimeUp(start, start - 10 * 60_000L))
    }

    // Link address

    @Test
    fun onlyHttpsAddressesAreOpened() {
        assertTrue(DeviceLink.isSafeLinkUrl("https://app.textbee.dev/link-device?code=K7QX-2M9P"))
        assertTrue(DeviceLink.isSafeLinkUrl("HTTPS://app.textbee.dev/link-device"))
        assertFalse(DeviceLink.isSafeLinkUrl(null))
        assertFalse(DeviceLink.isSafeLinkUrl(""))
        assertFalse(DeviceLink.isSafeLinkUrl("https://"))
        assertFalse(DeviceLink.isSafeLinkUrl("http://app.textbee.dev/link-device"))
        assertFalse(DeviceLink.isSafeLinkUrl("javascript:alert(1)"))
        assertFalse(DeviceLink.isSafeLinkUrl("intent://scan/#Intent;end"))
        assertFalse(DeviceLink.isSafeLinkUrl(" https://app.textbee.dev"))
        assertFalse(DeviceLink.isSafeLinkUrl("https://app.textbee.dev/a b"))
    }

    // Push address step

    @Test
    fun theLastStepSucceedsOnASuccessAnswer() {
        assertEquals(FinishStep.DONE, DeviceLink.finishResult(200, null).step)
    }

    @Test
    fun aRemovedDeviceEndsTheSignIn() {
        val result = DeviceLink.finishResult(404, """{"error":"Device not found"}""")
        assertEquals(FinishStep.END, result.step)
        assertEquals(DeviceLink.DEVICE_REMOVED, result.message)
    }

    @Test
    fun aRefusalFromTheNetworkEdgeCanBeTriedAgain() {
        val retry = DeviceLink.FinishResult(FinishStep.RETRY, DeviceLink.FINISH_FAILED)
        val page = "<html><head><title>Attention Required!</title></head><body>blocked</body></html>"
        assertEquals(retry, DeviceLink.finishResult(403, page))
        assertEquals(retry, DeviceLink.finishResult(401, page))
        assertEquals(retry, DeviceLink.finishResult(403, ""))
        assertEquals(retry, DeviceLink.finishResult(401, null))
        assertEquals(retry, DeviceLink.finishResult(403, "[]"))
    }

    @Test
    fun aRevokedOrLimitedKeyEndsTheSignInWithTheAppText() {
        val revoked = DeviceLink.finishResult(401, """{"error":"Unauthorized","code":"AUTH_INVALID"}""")
        assertEquals(DeviceLink.FinishResult(FinishStep.END, DeviceLink.NO_LONGER_CONNECTED), revoked)
        val limited = DeviceLink.finishResult(403, """{"error":"This key works only for its own phone.","code":"KEY_SCOPE"}""")
        assertEquals(DeviceLink.FinishResult(FinishStep.END, DeviceLink.NO_LONGER_CONNECTED), limited)
    }

    @Test
    fun otherFailuresOfferTryAgainWithTheServerText() {
        assertEquals(DeviceLink.FinishResult(FinishStep.RETRY, DeviceLink.FINISH_FAILED), DeviceLink.finishResult(null, null))
        assertEquals(DeviceLink.FinishResult(FinishStep.RETRY, DeviceLink.FINISH_FAILED), DeviceLink.finishResult(502, "<html></html>"))
        assertEquals(DeviceLink.FinishResult(FinishStep.RETRY, "Plan limit."), DeviceLink.finishResult(429, """{"message":"Plan limit."}"""))
        assertEquals(DeviceLink.FinishResult(FinishStep.RETRY, DeviceLink.FINISH_FAILED), DeviceLink.finishResult(400, "{}"))
    }

    // Server text

    @Test
    fun theErrorTextIsReadFromErrorThenMessage() {
        assertEquals("A", DeviceLink.serverText("""{"error":"A","message":"B"}"""))
        assertEquals("B", DeviceLink.serverText("""{"message":"B"}"""))
        assertNull(DeviceLink.serverText("""{"message":["a","b"]}"""))
        assertNull(DeviceLink.serverText("""{"error":"  "}"""))
        assertNull(DeviceLink.serverText("[]"))
        assertNull(DeviceLink.serverText(null))
    }

    @Test
    fun reasonPhrasesAndFrameworkNamesAreNotShown() {
        assertNull(DeviceLink.serverText("""{"error":"Unauthorized","code":"AUTH_INVALID"}"""))
        assertNull(DeviceLink.serverText("""{"statusCode":429,"message":"ThrottlerException: Too Many Requests"}"""))
        assertNull(DeviceLink.serverText("""{"message":"Cannot POST /api/v1/auth/device-links","error":"Not Found","statusCode":404}"""))
        assertNull(DeviceLink.serverText("""{"message":"Internal server error","statusCode":500}"""))
        assertNull(DeviceLink.serverText("""{"error":"Forbidden."}"""))
        assertNull(DeviceLink.serverText("""{"error":"too many requests"}"""))
        assertNull(DeviceLink.serverText("""{"message":"TypeError: x is undefined"}"""))
    }

    @Test
    fun aHumanMessageIsUsedWhenTheErrorIsOnlyAReasonPhrase() {
        assertEquals("Plan limit reached.", DeviceLink.serverText("""{"error":"Bad Request","message":"Plan limit reached."}"""))
        assertEquals("Error sending the code. Try again.", DeviceLink.serverText("""{"error":"Error sending the code. Try again."}"""))
    }

    @Test
    fun aFrameworkTextOnPollFallsBackToTheAppText() {
        assertEquals(DeviceLink.UNEXPECTED, DeviceLink.pollResult(401, """{"error":"Unauthorized"}""").message)
        assertEquals(DeviceLink.NOT_FOUND, DeviceLink.pollResult(404, """{"error":"Not Found"}""").message)
    }

    @Test
    fun aPollThatIsOutIsAlwaysReadToTheEnd() {
        // Shown again, or hidden, while a poll is out: no second loop, no stop
        assertEquals(DeviceLink.VisibilityStep.KEEP, DeviceLink.visibilityStep(visible = true, loopRunning = true, pollInFlight = true))
        assertEquals(DeviceLink.VisibilityStep.KEEP, DeviceLink.visibilityStep(visible = false, loopRunning = true, pollInFlight = true))
    }

    @Test
    fun theScreenPollsAtOnceWhenItIsShown() {
        assertEquals(DeviceLink.VisibilityStep.START, DeviceLink.visibilityStep(visible = true, loopRunning = false, pollInFlight = false))
        assertEquals(DeviceLink.VisibilityStep.POLL_NOW, DeviceLink.visibilityStep(visible = true, loopRunning = true, pollInFlight = false))
    }

    @Test
    fun aHiddenScreenStopsBetweenPolls() {
        assertEquals(DeviceLink.VisibilityStep.STOP, DeviceLink.visibilityStep(visible = false, loopRunning = true, pollInFlight = false))
        assertEquals(DeviceLink.VisibilityStep.KEEP, DeviceLink.visibilityStep(visible = false, loopRunning = false, pollInFlight = false))
    }

    @Test
    fun aRestoredScreenGoesOnOnlyForAConnectedPhone() {
        assertTrue(DeviceLink.continuesAfterRestore(true, "665f1c2ab3d4e5f6a7b8c9d0", "txb_key"))
        assertFalse(DeviceLink.continuesAfterRestore(true, "", "txb_key"))
        assertFalse(DeviceLink.continuesAfterRestore(true, "665f1c2ab3d4e5f6a7b8c9d0", null))
        // Cancel, or sign-in not available, leaves for the connect step even on a connected phone
        assertFalse(DeviceLink.continuesAfterRestore(false, "665f1c2ab3d4e5f6a7b8c9d0", "txb_key"))
    }

    @Test
    fun aReconnectToTheSameDeviceKeepsTheReceiveChoice() {
        assertTrue(DeviceLink.receiveKeysToClear("665f1c2ab3d4e5f6a7b8c9d0", "665f1c2ab3d4e5f6a7b8c9d0").isEmpty())
    }

    @Test
    fun aSignInAsAnotherDeviceTurnsReceivingOff() {
        val receive = setOf(AppConstants.SHARED_PREFS_RECEIVE_SMS_ENABLED_KEY)
        assertEquals(receive, DeviceLink.receiveKeysToClear("665f1c2ab3d4e5f6a7b8c9d0", "775f1c2ab3d4e5f6a7b8c9d1"))
        // No device was stored: first setup, or after a disconnect
        assertEquals(receive, DeviceLink.receiveKeysToClear(null, "665f1c2ab3d4e5f6a7b8c9d0"))
        assertEquals(receive, DeviceLink.receiveKeysToClear("", "665f1c2ab3d4e5f6a7b8c9d0"))
        // The new connection itself is never cleared
        val cleared = DeviceLink.receiveKeysToClear("665f1c2ab3d4e5f6a7b8c9d0", "775f1c2ab3d4e5f6a7b8c9d1")
        assertFalse(AppConstants.SHARED_PREFS_DEVICE_ID_KEY in cleared)
        assertFalse(AppConstants.SHARED_PREFS_API_KEY_KEY in cleared)
    }

    @Test
    fun aFailedLastStepSaysWhenTheApprovalIsOnlyInMemory() {
        assertEquals(DeviceLink.NOT_SAVED, DeviceLink.finishFailureText(approvalSaved = false, message = "No network."))
        assertEquals(DeviceLink.NOT_SAVED, DeviceLink.finishFailureText(approvalSaved = false, message = null))
        assertEquals("No network.", DeviceLink.finishFailureText(approvalSaved = true, message = "No network."))
        assertEquals(DeviceLink.FINISH_FAILED, DeviceLink.finishFailureText(approvalSaved = true, message = null))
    }

    @Test
    fun onlyAnswersForTheCurrentSignInCount() {
        assertTrue(DeviceLink.isSameAttempt("token-a", "token-a"))
        assertFalse(DeviceLink.isSameAttempt("token-b", "token-a"))
        assertFalse(DeviceLink.isSameAttempt(null, "token-a"))
    }

    @Test
    fun textIsCutWithoutSplittingACharacter() {
        assertEquals("Pixel 8", DeviceLink.cut("Pixel 8", 60))
        assertEquals("a".repeat(60), DeviceLink.cut("a".repeat(70), 60))
        val emoji = "\uD83D\uDE00"
        val cut = DeviceLink.cut("a".repeat(59) + emoji, 60)
        assertEquals("a".repeat(59), cut)
        assertFalse(Character.isHighSurrogate(cut.last()))
        assertEquals("a".repeat(58) + emoji, DeviceLink.cut("a".repeat(58) + emoji + "b", 60))
    }

    // Saved state

    @Test
    fun aPendingSignInResumesOnlyWhileTheCodeCanBeApproved() {
        val session = DeviceLinkSession(displayCode = "K7QX-2M9P", pollToken = "t", startedAtMs = 1_000_000L)
        assertTrue(session.canResume(1_000_000L + 60_000L))
        assertFalse(session.canResume(1_000_000L + DeviceLink.MAX_WAIT_MS))
        assertFalse(DeviceLinkSession().canResume(0L))
    }

    @Test
    fun anApprovedSignInResumesForADay() {
        val start = 1_000_000_000L
        val session = DeviceLinkSession(
            displayCode = "K7QX-2M9P", pollToken = "t", startedAtMs = start,
            apiKey = "txb_key", deviceId = "665f1c2ab3d4e5f6a7b8c9d0"
        )
        assertTrue(session.isApproved)
        assertTrue(session.canResume(start + DeviceLink.MAX_WAIT_MS * 10))
        assertTrue(session.canResume(start + 24 * 3_600_000L - 1))
        assertFalse(session.canResume(start + 24 * 3_600_000L))
        assertFalse(session.canResume(start - 10 * 60_000L))
    }

    // Return to the app

    @Test
    fun theLinkOpenedOnThisPhoneCarriesTheAppMarker() {
        assertEquals(
            "https://app.textbee.dev/link-device?code=K7QX-2M9P&from=app&app=com.vernu.sms",
            DeviceLink.appLink("https://app.textbee.dev/link-device?code=K7QX-2M9P", "com.vernu.sms"),
        )
        assertEquals(
            "https://app.textbee.dev/link-device?code=K7QX-2M9P&from=app&app=com.vernu.sms.dev",
            DeviceLink.appLink("https://app.textbee.dev/link-device?code=K7QX-2M9P", "com.vernu.sms.dev"),
        )
    }

    @Test
    fun theMarkerFitsAnyLinkShape() {
        assertEquals("https://a.example/x?from=app&app=com.vernu.sms", DeviceLink.appLink("https://a.example/x", "com.vernu.sms"))
        assertEquals("https://a.example/x?from=app&app=com.vernu.sms", DeviceLink.appLink("https://a.example/x?", "com.vernu.sms"))
        assertEquals("https://a.example/x?a=1&from=app&app=com.vernu.sms", DeviceLink.appLink("https://a.example/x?a=1&", "com.vernu.sms"))
        assertEquals(
            "https://a.example/x?code=1&from=app&app=com.vernu.sms#top",
            DeviceLink.appLink("https://a.example/x?code=1#top", "com.vernu.sms"),
        )
        assertEquals("https://a.example/x?from=app&app=a%26b%3Dc", DeviceLink.appLink("https://a.example/x", "a&b=c"))
    }

    @Test
    fun onlyTheExactReturnLinkBringsTheAppForward() {
        assertTrue(DeviceLink.isReturnLink("textbee", "device-link", "/done"))
        assertFalse(DeviceLink.isReturnLink("https", "device-link", "/done"))
        assertFalse(DeviceLink.isReturnLink("textbee", "device-health", "/done"))
        assertFalse(DeviceLink.isReturnLink("textbee", "device-link", "/done/x"))
        assertFalse(DeviceLink.isReturnLink("textbee", "device-link", ""))
        assertFalse(DeviceLink.isReturnLink(null, null, null))
    }

    @Test
    fun reconnectModeComesFromTheIntentOrTheSignInInProgress() {
        assertTrue(DeviceLink.addsApiKey(fromIntent = true, fromSignIn = false))
        // Android started the screen again from the return link, without the intent extra
        assertTrue(DeviceLink.addsApiKey(fromIntent = false, fromSignIn = true))
        assertTrue(DeviceLink.addsApiKey(fromIntent = true, fromSignIn = true))
        // A first setup has neither and goes on to the setup steps
        assertFalse(DeviceLink.addsApiKey(fromIntent = false, fromSignIn = false))
    }

    @Test
    fun aReturnWithNothingToShowOpensTheAppStart() {
        assertTrue(DeviceLink.returnOpensAppStart(restored = false, hasActiveSession = false))
        assertFalse(DeviceLink.returnOpensAppStart(restored = false, hasActiveSession = true))
        assertFalse(DeviceLink.returnOpensAppStart(restored = true, hasActiveSession = false))
        assertFalse(DeviceLink.returnOpensAppStart(restored = true, hasActiveSession = true))
    }

    // Time left

    private val expiresAt = "2026-11-26T12:10:00.000Z"
    private val expiresAtMs = 1_795_695_000_000L

    @Test
    fun theCreateAnswerGivesTheTimeLeft() {
        val withSeconds = createAnswer.replace("\"pollIntervalSeconds\":3", "\"pollIntervalSeconds\":3,\"secondsLeft\":581")
        val created = DeviceLink.createResult(201, withSeconds, nowMs = expiresAtMs - 30_000L) as CreateResult.Ready
        assertEquals(581L, created.request.secondsLeft)
        // An older server sends only expiresAt
        val older = DeviceLink.createResult(201, createAnswer, nowMs = expiresAtMs - 300_000L) as CreateResult.Ready
        assertEquals(300L, older.request.secondsLeft)
        // A fast phone clock shows no time instead of a code that looks expired
        val fastClock = DeviceLink.createResult(201, createAnswer, nowMs = expiresAtMs + 60_000L) as CreateResult.Ready
        assertNull(fastClock.request.secondsLeft)
        assertNull(ready("""{"data":{"displayCode":"K7QX-2M9P","pollToken":"abc"}}""").secondsLeft)
    }

    @Test
    fun theServerSecondsWinOverThePhoneClock() {
        // A phone clock an hour behind would read 70 minutes from expiresAt
        assertEquals(542L, DeviceLink.codeSecondsLeft(542.0, expiresAtMs, expiresAtMs - 4_200_000L))
        assertEquals(542L, DeviceLink.codeSecondsLeft(542.9, null, 0L))
    }

    @Test
    fun withoutServerSecondsExpiresAtAndThePhoneClockAreUsed() {
        assertEquals(599L, DeviceLink.codeSecondsLeft(null, expiresAtMs, expiresAtMs - 599_000L))
        assertEquals(599L, DeviceLink.codeSecondsLeft(Double.NaN, expiresAtMs, expiresAtMs - 599_000L))
        assertNull(DeviceLink.codeSecondsLeft(null, null, expiresAtMs))
    }

    @Test
    fun theServerTimeIsTrustedUpToTheLongestWait() {
        // A later server may give codes longer than 10 minutes
        assertEquals(1_800L, DeviceLink.codeSecondsLeft(1_800.0, null, 0L))
        assertEquals(2_700L, DeviceLink.codeSecondsLeft(3_600.0, null, 0L))
        assertEquals(2_700L, DeviceLink.codeSecondsLeft(Double.POSITIVE_INFINITY, null, 0L))
        assertEquals(0L, DeviceLink.codeSecondsLeft(-5.0, null, 0L))
    }

    @Test
    fun aWrongPhoneClockShowsNoTime() {
        // Already ended, or longer than one code works: the phone clock is wrong
        assertNull(DeviceLink.codeSecondsLeft(null, expiresAtMs, expiresAtMs + 60_000L))
        assertNull(DeviceLink.codeSecondsLeft(null, expiresAtMs, expiresAtMs))
        assertNull(DeviceLink.codeSecondsLeft(null, expiresAtMs, expiresAtMs - 601_000L))
        assertNull(DeviceLink.codeSecondsLeft(null, expiresAtMs, expiresAtMs - 4_200_000L))
        assertEquals(600L, DeviceLink.codeSecondsLeft(null, expiresAtMs, expiresAtMs - 600_000L))
    }

    @Test
    fun aSavedSignInReadsItsCountdownFromThePhoneClock() {
        val started = 1_000_000L
        assertEquals(
            DeviceLink.Countdown(secondsLeft = 480L, totalMs = 600_000L),
            DeviceLink.restoredCountdown(started + 600_000L, started, started + 120_000L)
        )
        assertEquals(
            DeviceLink.Countdown(secondsLeft = 0L, totalMs = 600_000L),
            DeviceLink.restoredCountdown(started + 600_000L, started, started + 700_000L)
        )
        // A save made with a long server time keeps it, up to the longest wait
        assertEquals(
            DeviceLink.Countdown(secondsLeft = 2_700L, totalMs = 2_700_000L),
            DeviceLink.restoredCountdown(started + 9_000_000L, started, started)
        )
    }

    @Test
    fun anOlderSaveHasNoCountdown() {
        assertNull(DeviceLink.restoredCountdown(null, 1_000_000L, 1_200_000L))
    }

    @Test
    fun theTickWakesWhenTheShownSecondChanges() {
        assertEquals(1_000L, DeviceLink.nextTickMs(600_000L))
        assertEquals(1L, DeviceLink.nextTickMs(599_001L))
        assertEquals(999L, DeviceLink.nextTickMs(599_999L))
        assertEquals(500L, DeviceLink.nextTickMs(500L))
        assertEquals(1L, DeviceLink.nextTickMs(1L))
        assertNull(DeviceLink.nextTickMs(0L))
        assertNull(DeviceLink.nextTickMs(-20L))
    }

    @Test
    fun screenReadersHearTheTimeInWords() {
        assertEquals("9 minutes 41 seconds left", DeviceLink.timeLeftDescription(581L))
        assertEquals("1 minute 1 second left", DeviceLink.timeLeftDescription(61L))
        assertEquals("10 minutes left", DeviceLink.timeLeftDescription(600L))
        assertEquals("59 seconds left", DeviceLink.timeLeftDescription(59L))
        assertEquals("0 seconds left", DeviceLink.timeLeftDescription(0L))
    }

    @Test
    fun theCountdownRoundsUpAndStopsAt0() {
        assertEquals(600L, DeviceLink.countdownSeconds(600_000L, 0L))
        assertEquals(600L, DeviceLink.countdownSeconds(600_000L, 1L))
        assertEquals(599L, DeviceLink.countdownSeconds(600_000L, 1_000L))
        assertEquals(1L, DeviceLink.countdownSeconds(600_000L, 599_999L))
        assertEquals(0L, DeviceLink.countdownSeconds(600_000L, 600_000L))
        assertEquals(0L, DeviceLink.countdownSeconds(600_000L, 700_000L))
    }

    @Test
    fun theTimeLeftReadsAsMinutesAndSeconds() {
        assertEquals("10:00 left", DeviceLink.timeLeftText(600L))
        assertEquals("9:41 left", DeviceLink.timeLeftText(581L))
        assertEquals("1:00 left", DeviceLink.timeLeftText(60L))
        assertEquals("0:59 left", DeviceLink.timeLeftText(59L))
        assertEquals("0:05 left", DeviceLink.timeLeftText(5L))
        assertEquals("0:00 left", DeviceLink.timeLeftText(0L))
        assertEquals("0:00 left", DeviceLink.timeLeftText(-3L))
    }

    @Test
    fun theTimeIsShortUnderAMinute() {
        assertFalse(DeviceLink.isTimeShort(60L))
        assertTrue(DeviceLink.isTimeShort(59L))
        assertTrue(DeviceLink.isTimeShort(0L))
    }

    @Test
    fun theBarShrinksWithTheTimeLeft() {
        assertEquals(1f, DeviceLink.timeLeftFraction(600_000L, 600_000L), 0f)
        assertEquals(0.5f, DeviceLink.timeLeftFraction(300_000L, 600_000L), 0f)
        assertEquals(0f, DeviceLink.timeLeftFraction(-1_000L, 600_000L), 0f)
        assertEquals(1f, DeviceLink.timeLeftFraction(700_000L, 600_000L), 0f)
        assertEquals(0f, DeviceLink.timeLeftFraction(5_000L, 0L), 0f)
    }

    @Test
    fun anIsoTimeIsRead() {
        assertEquals(expiresAtMs, DeviceLink.isoTimeMs(expiresAt))
        assertEquals(expiresAtMs, DeviceLink.isoTimeMs("2026-11-26T12:10:00Z"))
        assertNull(DeviceLink.isoTimeMs("2026-11-26 12:10"))
        assertNull(DeviceLink.isoTimeMs("2026-11-26T12:10:00.000+01:00"))
        assertNull(DeviceLink.isoTimeMs(""))
        assertNull(DeviceLink.isoTimeMs(null))
    }
}
