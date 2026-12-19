package com.vernu.sms.ui.components

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import com.vernu.sms.helpers.SmsDisclosure

// Shown before the SMS permission prompt until the user agrees once
@Composable
fun SmsDisclosureDialog(onAgree: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(SmsDisclosure.TITLE) },
        text = { Text(SmsDisclosure.BODY) },
        confirmButton = {
            TextButton(onClick = onAgree) { Text(SmsDisclosure.AGREE) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(SmsDisclosure.NOT_NOW) }
        }
    )
}
