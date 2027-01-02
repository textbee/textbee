package com.vernu.sms.ui.onboarding

import android.content.Context
import android.os.Build
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.vernu.sms.ApiManagerKt
import com.vernu.sms.AppConstants
import com.vernu.sms.BuildConfig
import com.vernu.sms.TextbeeUtils
import com.vernu.sms.dtos.RegisterDeviceInputDTO
import com.vernu.sms.dtos.SimInfoCollectionDTO
import com.vernu.sms.helpers.ApiKeyInput
import com.vernu.sms.helpers.ApiKeyStatus
import com.vernu.sms.helpers.Diagnostics
import com.vernu.sms.helpers.HeartbeatManager
import com.vernu.sms.helpers.InstallId
import com.vernu.sms.helpers.InstallSource
import com.vernu.sms.helpers.OldApp
import com.vernu.sms.helpers.PushState
import com.vernu.sms.helpers.PushToken
import com.vernu.sms.helpers.RegistrationChecks
import com.vernu.sms.helpers.SharedPreferenceHelper
import com.vernu.sms.helpers.serverErrorMessage
import com.vernu.sms.helpers.ChannelLinks
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

data class OnboardingState(
    val apiKey: String = "",
    val deviceId: String = "",
    val deviceName: String = "${Build.BRAND} ${Build.MODEL}",
    val isReturningUser: Boolean = false,
    val useExistingDeviceId: Boolean = false,
    val isQrScanned: Boolean = false,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val registeredDeviceId: String? = null,
    val registeredDeviceName: String? = null,
    // The sign-in suggested receiving SMS and the user has not answered yet, so the done screen asks
    val suggestReceiveSms: Boolean = false,
    // What the sign-in says about the old app, shown on the done screen
    val oldAppStep: OldApp.Step = OldApp.Step.NONE,
    // The battery step asked, so the last screen does not ask again
    val batteryStepShown: Boolean = false,
    // Only the key changes; the device and its settings stay
    val isAddingApiKey: Boolean = false
)

// A very long single line of text cannot be laid out, so the setup fields keep only this much
private const val MAX_FIELD_LENGTH = 200

// A push token that takes longer than this must not hold back the answer about a wrong key
private const val KEY_CHECK_AFTER_MS = 3_000L

class OnboardingViewModel(private val saved: SavedStateHandle) : ViewModel() {

    // The mode and the device survive process death, so a restored screen never registers a second device
    private val _state = MutableStateFlow(
        OnboardingState(
            deviceId = saved[KEY_DEVICE_ID] ?: "",
            isReturningUser = saved[KEY_RETURNING] ?: false,
            useExistingDeviceId = saved[KEY_USE_EXISTING] ?: false,
            isAddingApiKey = saved[KEY_ADDING_API_KEY] ?: false,
            suggestReceiveSms = saved[KEY_SUGGEST_RECEIVE_SMS] ?: false,
            registeredDeviceId = saved[KEY_REGISTERED_ID],
            registeredDeviceName = saved[KEY_REGISTERED_NAME],
            oldAppStep = OldApp.stepNamed(saved[KEY_OLD_APP_STEP]),
            batteryStepShown = saved[KEY_BATTERY_STEP_SHOWN] ?: false
        )
    )
    val state: StateFlow<OnboardingState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            _state.collect {
                saved[KEY_DEVICE_ID] = it.deviceId
                saved[KEY_RETURNING] = it.isReturningUser
                saved[KEY_USE_EXISTING] = it.useExistingDeviceId
                saved[KEY_ADDING_API_KEY] = it.isAddingApiKey
                saved[KEY_SUGGEST_RECEIVE_SMS] = it.suggestReceiveSms
                // With the step, since its text names the device
                saved[KEY_REGISTERED_ID] = it.registeredDeviceId
                saved[KEY_REGISTERED_NAME] = it.registeredDeviceName
                saved[KEY_OLD_APP_STEP] = it.oldAppStep.name
                saved[KEY_BATTERY_STEP_SHOWN] = it.batteryStepShown
            }
        }
    }

    companion object {
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_RETURNING = "returning_user"
        private const val KEY_USE_EXISTING = "use_existing_device_id"
        private const val KEY_ADDING_API_KEY = "adding_api_key"
        private const val KEY_SUGGEST_RECEIVE_SMS = "suggest_receive_sms"
        private const val KEY_REGISTERED_ID = "registered_device_id"
        private const val KEY_REGISTERED_NAME = "registered_device_name"
        private const val KEY_OLD_APP_STEP = "old_app_step"
        private const val KEY_BATTERY_STEP_SHOWN = "battery_step_shown"
    }

    private val pushToken = SetupPushToken(viewModelScope)

    private val _registrationSuccess = Channel<Unit>(Channel.CONFLATED)
    val registrationSuccess = _registrationSuccess.receiveAsFlow()

    fun setApiKey(key: String) {
        _state.update { it.copy(apiKey = ApiKeyInput.clean(key), errorMessage = null, isQrScanned = false) }
    }

    fun onQrScanned(key: String) {
        _state.update { it.copy(apiKey = ApiKeyInput.clean(key), errorMessage = null, isQrScanned = true) }
    }

    fun setDeviceId(id: String) {
        _state.update { it.copy(deviceId = id.trim().take(MAX_FIELD_LENGTH), errorMessage = null) }
    }

    fun setDeviceName(name: String) {
        _state.update { it.copy(deviceName = name.take(MAX_FIELD_LENGTH)) }
    }

    fun setReturningUser(returning: Boolean) {
        _state.update { it.copy(isReturningUser = returning, useExistingDeviceId = returning) }
    }

    fun startAddApiKey(deviceId: String) {
        _state.update {
            it.copy(isAddingApiKey = true, isReturningUser = true, useExistingDeviceId = true, deviceId = deviceId)
        }
    }

    fun setUseExistingDeviceId(use: Boolean) {
        _state.update { it.copy(useExistingDeviceId = use, deviceId = if (!use) "" else it.deviceId) }
    }

    fun clearError() {
        _state.update { it.copy(errorMessage = null) }
    }

    // Sign-in connected the phone; the done screen shows this device
    fun setRegistered(deviceId: String, name: String) {
        _state.update { it.copy(registeredDeviceId = deviceId, registeredDeviceName = name) }
    }

    // Set when the sign-in suggests it, cleared once the user answers the question
    fun setSuggestReceiveSms(suggest: Boolean) {
        _state.update { it.copy(suggestReceiveSms = suggest) }
    }

    fun setOldAppStep(step: OldApp.Step) {
        _state.update { it.copy(oldAppStep = step) }
    }

    fun setBatteryStepShown() {
        _state.update { it.copy(batteryStepShown = true) }
    }

    fun registerOrUpdateDevice(context: Context) {
        val current = _state.value
        val apiKey = current.apiKey
        val storedDeviceId = SharedPreferenceHelper.getSharedPreferenceString(
            context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, ""
        ) ?: ""
        val request = RegistrationChecks.deviceRequest(
            current.isAddingApiKey, storedDeviceId,
            current.isReturningUser, current.useExistingDeviceId, current.deviceId
        )
        if (request == null) {
            _state.update { it.copy(errorMessage = "This phone is not connected to a device yet.") }
            return
        }
        val deviceId = request.deviceId
        val shouldUpdate = request.update

        if (apiKey.isEmpty()) {
            _state.update { it.copy(errorMessage = "Please enter your API key.") }
            return
        }
        ApiKeyInput.problem(apiKey)?.let { problem ->
            _state.update { it.copy(errorMessage = problem) }
            return
        }
        if (!current.isAddingApiKey && (current.isReturningUser || current.useExistingDeviceId) && deviceId.isEmpty()) {
            _state.update { it.copy(errorMessage = "Please enter your Device ID.") }
            return
        }
        if (shouldUpdate && !RegistrationChecks.isValidDeviceId(deviceId)) {
            _state.update { it.copy(errorMessage = RegistrationChecks.INVALID_DEVICE_ID) }
            return
        }

        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, errorMessage = null) }
            try {
                val app = context.applicationContext
                pushToken.start { PushToken.request(app) }
                val push = withTimeoutOrNull(KEY_CHECK_AFTER_MS) { pushToken.take { PushToken.request(app) } } ?: run {
                    if (isKeyRefused(apiKey)) {
                        _state.update { it.copy(isLoading = false, errorMessage = refusedKeyText(current.isAddingApiKey)) }
                        return@launch
                    }
                    pushToken.take { PushToken.request(app) }
                }
                val collectedSimInfo = SimInfoCollectionDTO().apply {
                    lastUpdated = System.currentTimeMillis()
                    sims = TextbeeUtils.collectSimInfo(context)
                }
                val input = RegisterDeviceInputDTO().apply {
                    push.applyTo(this)
                    // Adding a key leaves the gateway switch and the name as they are
                    enabled = if (current.isAddingApiKey) null else true
                    brand = Build.BRAND
                    manufacturer = Build.MANUFACTURER
                    model = Build.MODEL
                    buildId = Build.ID
                    os = "Android"
                    osVersion = Build.VERSION.RELEASE
                    osApiLevel = Build.VERSION.SDK_INT
                    osBuildFingerprint = Build.VERSION.BASE_OS
                    appVersionCode = BuildConfig.VERSION_CODE
                    appVersionName = BuildConfig.VERSION_NAME
                    name = if (current.isAddingApiKey) null else current.deviceName.ifEmpty { "${Build.BRAND} ${Build.MODEL}" }
                    simInfo = collectedSimInfo
                    if (current.isAddingApiKey || push.token == null) installId = InstallId.get(context)
                    InstallSource.applyTo(this, context)
                }

                val response = if (shouldUpdate) {
                    ApiManagerKt.getApiService().updateDevice(deviceId, apiKey, input)
                } else {
                    ApiManagerKt.getApiService().registerDevice(apiKey, input)
                }

                if (response.isSuccessful) {
                    val data = response.body()?.data
                        ?: throw IllegalStateException("missing_response")
                    val registeredId = data["_id"] as? String
                        ?: throw IllegalStateException("missing_id")
                    val name = data["name"] as? String ?: ""
                    // A typed Device ID is a picked device too. Read before the stored ID changes.
                    val oldAppStep = OldApp.stepAfterSignIn(
                        reconnected = shouldUpdate, addedHere = OldApp.wasAdded(context, registeredId),
                        hadBefore = OldApp.hadBefore(context, storedDeviceId, registeredId), registeredId
                    )
                    if (!shouldUpdate) OldApp.saveAdded(context, registeredId)
                    if (storedDeviceId != registeredId) OldApp.saveEarlier(context, storedDeviceId)

                    SharedPreferenceHelper.setSharedPreferenceString(
                        context, AppConstants.SHARED_PREFS_DEVICE_ID_KEY, registeredId
                    )
                    SharedPreferenceHelper.setSharedPreferenceString(
                        context, AppConstants.SHARED_PREFS_API_KEY_KEY, apiKey
                    )
                    ApiKeyStatus.clear(context)
                    // A label saved for another account must not stay; the next who-am-i answer sets the right one
                    SharedPreferenceHelper.clearSharedPreference(context, AppConstants.SHARED_PREFS_ACCOUNT_EMAIL_KEY)
                    val resolvedName = name.ifEmpty { current.deviceName }
                    if (!current.isAddingApiKey || name.isNotEmpty()) {
                        SharedPreferenceHelper.setSharedPreferenceString(
                            context, AppConstants.SHARED_PREFS_DEVICE_NAME_KEY, resolvedName
                        )
                    }
                    if (!current.isAddingApiKey) {
                        SharedPreferenceHelper.setSharedPreferenceBoolean(
                            context, AppConstants.SHARED_PREFS_GATEWAY_ENABLED_KEY, true
                        )
                    }
                    PushState.connected(context, push)
                    if (!current.isAddingApiKey) HeartbeatManager.scheduleHeartbeat(context)
                    // Without a token this one also retries until the server said how messages arrive
                    if (current.isAddingApiKey || push.token == null) HeartbeatManager.triggerHeartbeat(context)
                    Diagnostics.identify(context)

                    _state.update {
                        it.copy(
                            isLoading = false,
                            registeredDeviceId = registeredId,
                            registeredDeviceName = resolvedName,
                            oldAppStep = oldAppStep
                        )
                    }
                    _registrationSuccess.send(Unit)
                } else {
                    _state.update {
                        it.copy(
                            isLoading = false,
                            errorMessage = when (response.code()) {
                                // The ID format is checked before the request, so a 400 is about another field.
                                400 -> response.serverErrorMessage() ?: "Request failed (400). Please try again."
                                401 -> refusedKeyText(current.isAddingApiKey)
                                404 -> if (current.isAddingApiKey) "This API key belongs to a different account than this device."
                                       else "Device ID not found. Verify it in your dashboard."
                                429 -> ChannelLinks.deviceLimitText
                                    ?: response.serverErrorMessage()
                                    ?: "You've reached your plan's device limit. Disable or remove another device, or upgrade your plan."
                                in 500..599 -> "Server error. Please try again in a moment."
                                else -> "Request failed (${response.code()}). Please try again."
                            }
                        )
                    }
                }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                val message = when {
                    e.message == "missing_id" -> "Unexpected server response. Please try again."
                    e.message?.contains("Unable to resolve host") == true ||
                    e.message?.contains("timeout") == true ||
                    e.message?.contains("connect") == true ->
                        "No internet connection. Check your network and retry."
                    else -> "Something went wrong. Please try again."
                }
                _state.update { it.copy(isLoading = false, errorMessage = message) }
                TextbeeUtils.logException(e, "Onboarding device registration failed")
            }
        }
    }

    private suspend fun isKeyRefused(apiKey: String): Boolean = try {
        ApiManagerKt.getApiService().whoAmI(apiKey).code() == 401
    } catch (e: Exception) {
        if (e is CancellationException) throw e
        false
    }

    private fun refusedKeyText(addingApiKey: Boolean) =
        if (addingApiKey) "This API key is not valid. Check that you copied the whole key and nothing more."
        else "Invalid API key. Go back and check that you copied the whole key and nothing more."
}
