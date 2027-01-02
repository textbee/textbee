package com.vernu.sms.helpers

// The one way the app shows an API key: first 8 characters, a gap, last 4. The same format as the dashboard.
object ApiKeyMask {
    const val GAP = "••••"

    // From this length the 8 + 4 format always hides at least 12 characters. Shorter keys show only a short start.
    private const val FULL_FORMAT_LENGTH = 24
    private const val SHORT_START = 4

    /** The key as the app shows it. Never the full key. */
    fun format(key: String): String = when {
        key.isEmpty() -> ""
        key.length >= FULL_FORMAT_LENGTH -> key.take(8) + GAP + key.takeLast(4)
        key.length >= SHORT_START * 2 -> key.take(SHORT_START) + GAP
        else -> GAP
    }
}
