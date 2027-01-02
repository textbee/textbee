package com.vernu.sms;

public class AppConstants {
    public static final String API_BASE_URL = BuildConfig.API_BASE_URL;

    // Names this app in outgoing requests. The API key is shared with any code
    // a customer writes, so without this a request from the app and one from
    // their own server look identical.
    public static final String CLIENT_HEADER = "x-sdk-client";
    public static final String CLIENT_NAME = "textbee-android/" + BuildConfig.VERSION_NAME;
    public static final String SHARED_PREFS_DEVICE_ID_KEY = "DEVICE_ID";
    public static final String SHARED_PREFS_API_KEY_KEY = "API_KEY";
    // The account label of the Settings "Account" row: set at sign-in, refreshed from who-am-i.
    // Display text only, not always an email. The stored key keeps its first name.
    public static final String SHARED_PREFS_ACCOUNT_EMAIL_KEY = "ACCOUNT_EMAIL";
    public static final String SHARED_PREFS_GATEWAY_ENABLED_KEY = "GATEWAY_ENABLED";
    // Subscription id saved by builds before the slot release. Read only to migrate it.
    public static final String SHARED_PREFS_PREFERRED_SIM_KEY = "PREFERRED_SIM";
    // Zero-based slot, -1 for the system default
    public static final String SHARED_PREFS_PREFERRED_SIM_SLOT_KEY = "PREFERRED_SIM_SLOT";
    public static final String SHARED_PREFS_RECEIVE_SMS_ENABLED_KEY = "RECEIVE_SMS_ENABLED";
    public static final String SHARED_PREFS_LAST_VERSION_CODE_KEY = "LAST_VERSION_CODE";
    public static final String SHARED_PREFS_LAST_VERSION_NAME_KEY = "LAST_VERSION_NAME";
    public static final String SHARED_PREFS_STICKY_NOTIFICATION_ENABLED_KEY = "STICKY_NOTIFICATION_ENABLED";
    // Set when the user agrees to the SMS disclosure shown before the SMS permission prompt
    public static final String SHARED_PREFS_SMS_DISCLOSURE_ACCEPTED_KEY = "SMS_DISCLOSURE_ACCEPTED";
    public static final String HEARTBEAT_WORK_TAG = "heartbeat";
    public static final String SHARED_PREFS_SMS_FILTER_CONFIG_KEY = "SMS_FILTER_CONFIG";
    public static final String SHARED_PREFS_DEVICE_NAME_KEY = "DEVICE_NAME";
    public static final String SHARED_PREFS_SMS_SEND_DELAY_SECONDS_KEY = "SMS_SEND_DELAY_SECONDS";
    /** Default delay between SMS sends (seconds). 5s helps avoid carrier/device throttling. */
    public static final int DEFAULT_SMS_SEND_DELAY_SECONDS = 5;
    public static final String SHARED_PREFS_LAST_HEARTBEAT_MS_KEY = "LAST_HEARTBEAT_MS";
    public static final String SHARED_PREFS_LAST_REPORTED_SETTINGS_KEY = "LAST_REPORTED_SETTINGS";
    public static final String SHARED_PREFS_LAST_TRIGGERED_SETTINGS_KEY = "LAST_TRIGGERED_SETTINGS";
    public static final String SHARED_PREFS_LAST_TRIGGERED_SETTINGS_AT_KEY = "LAST_TRIGGERED_SETTINGS_AT";

    // Settings the server returns on every heartbeat
    public static final String SHARED_PREFS_CONFIG_RECOVERY_POLL_KEY = "CONFIG_RECOVERY_POLL_ENABLED";
    public static final String SHARED_PREFS_CONFIG_DIRECT_UPLOAD_KEY = "CONFIG_DIRECT_UPLOAD_ENABLED";
    public static final String SHARED_PREFS_CONFIG_UPDATE_NOTIFICATIONS_KEY = "CONFIG_UPDATE_NOTIFICATIONS_ENABLED";
    public static final String SHARED_PREFS_CONFIG_LATEST_VERSION_CODE_KEY = "CONFIG_LATEST_VERSION_CODE";
    public static final String SHARED_PREFS_CONFIG_LATEST_VERSION_NAME_KEY = "CONFIG_LATEST_VERSION_NAME";
    public static final String SHARED_PREFS_CONFIG_PERIODIC_JOB_MINUTES_KEY = "CONFIG_PERIODIC_JOB_MINUTES";
    public static final String SHARED_PREFS_CONFIG_DEVICE_LOG_MAX_ENTRIES_KEY = "CONFIG_DEVICE_LOG_MAX_ENTRIES";
    public static final String SHARED_PREFS_CONFIG_CLAIM_MIN_GAP_SECONDS_KEY = "CONFIG_CLAIM_MIN_GAP_SECONDS";
    public static final String SHARED_PREFS_CONFIG_DIRECT_UPLOAD_RETRY_DELAY_SECONDS_KEY = "CONFIG_DIRECT_UPLOAD_RETRY_DELAY_SECONDS";
    public static final String SHARED_PREFS_CONFIG_SENDING_MARKER_YOUNG_MINUTES_KEY = "CONFIG_SENDING_MARKER_YOUNG_MINUTES";
    // The notices as a JSON array, missing when there are none
    public static final String SHARED_PREFS_CONFIG_NOTICE_KEY = "CONFIG_NOTICE";
    // When and by which build the notices were last saved
    public static final String SHARED_PREFS_CONFIG_NOTICES_SAVED_AT_KEY = "CONFIG_NOTICES_SAVED_AT";
    public static final String SHARED_PREFS_CONFIG_NOTICES_SAVED_BUILD_KEY = "CONFIG_NOTICES_SAVED_BUILD";
    // The ids of the last notices the user closed, as a JSON array
    public static final String SHARED_PREFS_NOTICE_CLOSED_IDS_KEY = "NOTICE_CLOSED_IDS";
    // The ids of the last notices shown as a system notification, as a JSON array
    public static final String SHARED_PREFS_NOTICE_NOTIFIED_IDS_KEY = "NOTICE_NOTIFIED_IDS";
    // The period the periodic job was last enqueued with
    public static final String SHARED_PREFS_APPLIED_PERIOD_MINUTES_KEY = "APPLIED_PERIOD_MINUTES";
    // True when it was enqueued to run on any network, also one Android did not check
    public static final String SHARED_PREFS_APPLIED_ANY_NETWORK_KEY = "APPLIED_ANY_NETWORK";

    // Send pacing without sleeping inside a worker
    public static final String SHARED_PREFS_NEXT_SEND_SLOT_MS_KEY = "NEXT_SEND_SLOT_MS";
    public static final String SHARED_PREFS_LAST_SEND_RESERVED_AT_MS_KEY = "LAST_SEND_RESERVED_AT_MS";
    public static final String SHARED_PREFS_NEXT_SEND_EXEC_SLOT_MS_KEY = "NEXT_SEND_EXEC_SLOT_MS";
    public static final String SHARED_PREFS_LAST_SEND_EXEC_RESERVED_AT_MS_KEY = "LAST_SEND_EXEC_RESERVED_AT_MS";
    public static final String SHARED_PREFS_LAST_RECOVERY_POLL_MS_KEY = "LAST_RECOVERY_POLL_MS";
    public static final String SHARED_PREFS_LAST_UPDATE_NOTIFIED_VERSION_CODE_KEY = "LAST_UPDATE_NOTIFIED_VERSION_CODE";
    public static final String SHARED_PREFS_LAST_PERMISSION_NOTIFIED_AT_KEY = "LAST_PERMISSION_NOTIFIED_AT";
    // When the server first refused the API key, 0 while it works
    public static final String SHARED_PREFS_API_KEY_REJECTED_AT_KEY = "API_KEY_REJECTED_AT";
    // A hash of the key the server refused, so the mark never applies to another key
    public static final String SHARED_PREFS_API_KEY_REJECTED_KEY_HASH_KEY = "API_KEY_REJECTED_KEY_HASH";
    public static final String SHARED_PREFS_LAST_API_KEY_NOTIFIED_AT_KEY = "LAST_API_KEY_NOTIFIED_AT";

    // Claiming messages from the server
    public static final String SHARED_PREFS_CONFIG_PULL_KEY = "CONFIG_PULL_ENABLED";
    public static final String SHARED_PREFS_CONFIG_PART_REPORTS_KEY = "CONFIG_PART_REPORTS_ENABLED";
    public static final String SHARED_PREFS_CONFIG_REFUSE_SEND_WITH_REJECTED_KEY_KEY = "CONFIG_REFUSE_SEND_WITH_REJECTED_KEY";
    public static final String SHARED_PREFS_CONFIG_BATTERY_PROMPT_KEY = "CONFIG_BATTERY_PROMPT_ENABLED";
    public static final String SHARED_PREFS_CONFIG_RATING_REQUEST_KEY = "CONFIG_RATING_REQUEST_ENABLED";
    // When the app last asked the server if it may request a rating
    public static final String SHARED_PREFS_LAST_RATING_CHECK_MS_KEY = "LAST_RATING_CHECK_MS";
    // Seconds between the claims of the sticky service, missing when the server wants none
    public static final String SHARED_PREFS_CONFIG_POLL_INTERVAL_SECONDS_KEY = "CONFIG_POLL_INTERVAL_SECONDS";
    // push, poll or none. Empty when the server sent none, missing before the first reply.
    public static final String SHARED_PREFS_CONFIG_DELIVERY_MODE_KEY = "CONFIG_DELIVERY_MODE";
    // The id of a claim until its reply is handled, so a lost reply can be asked for again
    public static final String SHARED_PREFS_PULL_CLAIM_ID_KEY = "PULL_CLAIM_ID";
    // True when the id was kept once for a message that could not be queued
    public static final String SHARED_PREFS_PULL_CLAIM_ID_KEPT_KEY = "PULL_CLAIM_ID_KEPT";
    // When the two times below were written; they count only while the clock is not earlier
    public static final String SHARED_PREFS_PULL_NEXT_CLAIM_SET_AT_MS_KEY = "PULL_NEXT_CLAIM_SET_AT_MS";
    public static final String SHARED_PREFS_PULL_BOOKED_SET_AT_MS_KEY = "PULL_BOOKED_SET_AT_MS";
    public static final String SHARED_PREFS_PULL_LAST_CLAIM_MS_KEY = "PULL_LAST_CLAIM_MS";
    public static final String SHARED_PREFS_PULL_NEXT_CLAIM_MS_KEY = "PULL_NEXT_CLAIM_MS";
    public static final String SHARED_PREFS_PULL_MORE_KEY = "PULL_MORE";
    public static final String SHARED_PREFS_PULL_BOOKED_UNTIL_MS_KEY = "PULL_BOOKED_UNTIL_MS";
    public static final String SHARED_PREFS_LAST_PUSH_RECEIVED_AT_MS_KEY = "LAST_PUSH_RECEIVED_AT_MS";
    public static final String SHARED_PREFS_DEDUPE_SKIP_COUNT_KEY = "DEDUPE_SKIP_COUNT";
    // Set by a disconnect until its push token delete succeeds
    public static final String SHARED_PREFS_FCM_TOKEN_RESET_PENDING_KEY = "FCM_TOKEN_RESET_PENDING";
    // True while this phone has no push token
    public static final String SHARED_PREFS_NO_PUSH_KEY = "NO_PUSH";
    // The user closed the home screen banner about late messages; back to unset with push or a new connection
    public static final String SHARED_PREFS_LATE_BANNER_CLOSED_KEY = "LATE_BANNER_CLOSED";
    // Set while the sticky notification is on because the app turned it on, not the user
    public static final String SHARED_PREFS_STICKY_BY_APP_KEY = "STICKY_BY_APP";
    // When this build first read the old dedupe store
    public static final String SHARED_PREFS_OLD_DEDUPE_READ_SINCE_MS_KEY = "OLD_DEDUPE_READ_SINCE_MS";
    // The devices this install added as new. Kept after a disconnect, so picking one again does not offer to remove the old app
    public static final String SHARED_PREFS_ADDED_DEVICE_IDS_KEY = "ADDED_DEVICE_IDS";
    public static final String SHARED_PREFS_EARLIER_DEVICE_IDS_KEY = "EARLIER_DEVICE_IDS";
}
