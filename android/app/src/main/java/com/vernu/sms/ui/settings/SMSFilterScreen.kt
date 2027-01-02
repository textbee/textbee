package com.vernu.sms.ui.settings

import android.Manifest
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.ArrowCircleRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.viewmodel.compose.viewModel
import com.vernu.sms.R
import com.vernu.sms.helpers.SMSFilterHelper
import com.vernu.sms.helpers.SMSFilterResult
import com.vernu.sms.helpers.SMSFilterResult.Outcome
import com.vernu.sms.helpers.SmsPermissionHelp
import com.vernu.sms.models.SMSFilterRule
import com.vernu.sms.ui.components.rememberReceiveSmsPermission
import com.vernu.sms.ui.theme.StatusColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SMSFilterScreen(
    onNavigateBack: () -> Unit,
    viewModel: SMSFilterViewModel = viewModel()
) {
    val config by viewModel.config.collectAsState()
    val simState by viewModel.simState.collectAsState()
    val receiveSmsEnabled by viewModel.receiveSmsEnabled.collectAsState()
    val context = LocalContext.current
    val smsPermission = rememberReceiveSmsPermission()
    val result = SMSFilterResult.of(
        config = config,
        receiveSmsEnabled = receiveSmsEnabled,
        smsPermissionGranted = smsPermission.granted,
        presentSlots = simState.sims.map { it.slot }.takeIf { simState.simsKnown }
    )

    // Picks up SIM changes, and settings changed outside this screen.
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) viewModel.refresh()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    var showDialog by remember { mutableStateOf(false) }
    var editingIndex by remember { mutableStateOf<Int?>(null) }

    // The main frame already applies the navigation bar
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.sms_filters_title), fontWeight = FontWeight.SemiBold) },
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(Icons.Default.ArrowBack, contentDescription = stringResource(R.string.sms_filters_back))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface
                )
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = {
                editingIndex = null
                showDialog = true
            }) {
                Icon(Icons.Default.Add, contentDescription = stringResource(R.string.sms_filters_add_rule))
            }
        }
    ) { padding ->
        // One scrolling list, so the SIM section never squeezes the rules.
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
            contentPadding = PaddingValues(bottom = 88.dp)
        ) {
            item {
                FilterSwitchRow(config.enabled, smsFilterResultText(result), viewModel::setEnabled)
                Divider()
            }

            if (result.outcome == Outcome.RECEIVE_OFF) {
                item {
                    FilterNote(
                        title = stringResource(R.string.sms_filters_receive_off_title),
                        text = stringResource(
                            if (config.enabled) R.string.sms_filters_receive_off_filter_on
                            else R.string.sms_filters_receive_off_filter_off
                        ),
                        // This screen opens only from Settings
                        action = stringResource(R.string.sms_filters_go_to_settings),
                        onAction = onNavigateBack
                    )
                }
            } else if (result.outcome == Outcome.NO_SMS_PERMISSION) {
                item {
                    FilterNote(
                        title = stringResource(R.string.sms_filters_no_permission_title),
                        text = stringResource(R.string.sms_filters_no_permission_text),
                        action = stringResource(
                            if (smsPermission.blocked) R.string.sms_filters_open_settings
                            else R.string.sms_filters_allow_sms_permission
                        ),
                        onAction = {
                            if (smsPermission.blocked) SmsPermissionHelp.openAppSettings(context)
                            else smsPermission.request()
                        }
                    )
                }
            }

            if (config.enabled) {
                item {
                    FilterModeChoice(config.mode, viewModel::setMode)
                    Divider()
                }

                val savedSlots = config.allowedSimSlots.orEmpty()
                // Hidden on a phone with one active SIM. Without phone access
                // the active SIMs are unknown, so the slot count decides.
                val showSims = simState.loaded && (simState.sims.size > 1 || savedSlots.isNotEmpty() ||
                    (!simState.permissionGranted && simState.modemCount > 1))
                if (showSims) {
                    item {
                        SimFilterSection(
                            savedSlots = savedSlots,
                            simState = simState,
                            onToggle = viewModel::toggleSimSlot,
                            onAllowAll = viewModel::allowAllSims,
                            onPermissionResult = { viewModel.refreshSims() }
                        )
                        Divider()
                    }
                }
            }

            if (config.rules.isEmpty()) {
                item { NoRules(config, result) }
            } else {
                item { FilterSectionTitle(rulesTitle(result), inUse = result.rulesInUse) }
                itemsIndexed(config.rules) { index, rule ->
                    FilterRuleRow(
                        rule = rule,
                        outcome = result.outcome,
                        onEdit = {
                            editingIndex = index
                            showDialog = true
                        },
                        onDelete = { viewModel.deleteRule(index) }
                    )
                    if (index < config.rules.lastIndex) {
                        Divider(modifier = Modifier.padding(start = 16.dp))
                    }
                }
            }
        }
    }

    if (showDialog) {
        FilterRuleDialog(
            rule = editingIndex?.let { config.rules.getOrNull(it) },
            onConfirm = { rule ->
                val idx = editingIndex
                if (idx != null) viewModel.updateRule(idx, rule) else viewModel.addRule(rule)
                showDialog = false
            },
            onDismiss = { showDialog = false }
        )
    }
}

@Composable
private fun FilterSwitchRow(enabled: Boolean, result: String, onEnabledChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .toggleable(value = enabled, role = Role.Switch, onValueChange = onEnabledChange)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(stringResource(R.string.sms_filters_enable), style = MaterialTheme.typography.bodyLarge)
            Text(
                result,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Spacer(modifier = Modifier.width(12.dp))
        // The row handles the tap, so the switch itself is display only.
        Switch(checked = enabled, onCheckedChange = null)
    }
}

@Composable
private fun FilterModeChoice(
    mode: SMSFilterHelper.FilterMode,
    onModeChange: (SMSFilterHelper.FilterMode) -> Unit
) {
    Column(modifier = Modifier.padding(vertical = 8.dp).selectableGroup()) {
        FilterModeRow(
            title = stringResource(R.string.sms_filters_allow_list),
            help = stringResource(R.string.sms_filters_allow_help),
            selected = mode == SMSFilterHelper.FilterMode.ALLOW_LIST,
            onSelect = { onModeChange(SMSFilterHelper.FilterMode.ALLOW_LIST) }
        )
        FilterModeRow(
            title = stringResource(R.string.sms_filters_block_list),
            help = stringResource(R.string.sms_filters_block_help),
            selected = mode == SMSFilterHelper.FilterMode.BLOCK_LIST,
            onSelect = { onModeChange(SMSFilterHelper.FilterMode.BLOCK_LIST) }
        )
    }
}

@Composable
private fun FilterModeRow(title: String, help: String, selected: Boolean, onSelect: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .selectable(selected = selected, role = Role.RadioButton, onClick = onSelect)
            .padding(horizontal = 16.dp, vertical = 10.dp)
    ) {
        RadioButton(selected = selected, onClick = null, modifier = Modifier.padding(top = 2.dp))
        Spacer(modifier = Modifier.width(16.dp))
        Column {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            Text(
                help,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun FilterNote(title: String, text: String, action: String? = null, onAction: () -> Unit = {}) {
    Surface(
        color = MaterialTheme.colorScheme.primaryContainer,
        contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
        shape = MaterialTheme.shapes.medium,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)
    ) {
        Column(modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = if (action == null) 12.dp else 0.dp)) {
            Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
            Text(text, style = MaterialTheme.typography.bodyMedium)
            if (action != null) {
                TextButton(
                    onClick = onAction,
                    contentPadding = PaddingValues(0.dp),
                    colors = ButtonDefaults.textButtonColors(
                        contentColor = MaterialTheme.colorScheme.onPrimaryContainer
                    )
                ) { Text(action, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}

@Composable
private fun NoRules(config: SMSFilterHelper.FilterConfig, result: SMSFilterResult) {
    val title = stringResource(R.string.sms_filters_no_rules)
    if (config.enabled) {
        FilterNote(
            title = title,
            text = when {
                result.outcome != Outcome.FORWARDS_ALL -> stringResource(R.string.sms_filters_add_first_rule)
                config.mode == SMSFilterHelper.FilterMode.BLOCK_LIST -> stringResource(R.string.sms_filters_add_first_block_rule)
                result.simSlots.isEmpty() -> stringResource(R.string.sms_filters_add_first_allow_rule)
                else -> stringResource(R.string.sms_filters_add_first_allow_rule_sims, simNames(result.simSlots))
            }
        )
        return
    }
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(
            Icons.Default.FilterList,
            contentDescription = null,
            modifier = Modifier.size(48.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Text(title, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            stringResource(R.string.sms_filters_no_rules_off),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
    }
}

@Composable
private fun FilterSectionTitle(text: String, inUse: Boolean = true) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        color = if (inUse) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
            .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 4.dp)
            .semantics { heading() }
    )
}

@Composable
private fun rulesTitle(result: SMSFilterResult): String = stringResource(
    when (result.outcome) {
        Outcome.FORWARDS_ONLY_MATCHES -> R.string.sms_filters_rules_forward
        Outcome.FORWARDS_ALL_EXCEPT_MATCHES -> R.string.sms_filters_rules_block
        // An SMS from an unknown SIM can still pass the SIM check and meet the rules
        Outcome.NO_SELECTED_SIM -> R.string.sms_filters_rules_saved
        else -> R.string.sms_filters_rules_not_in_use
    }
)

@Composable
private fun SimFilterSection(
    savedSlots: List<Int>,
    simState: FilterSimState,
    onToggle: (Int) -> Boolean,
    onAllowAll: () -> Unit,
    onPermissionResult: () -> Unit
) {
    FilterSectionTitle(stringResource(R.string.sms_filters_receive_sims))
    Column(modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) {
        Text(
            stringResource(R.string.sms_filters_sim_help),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (simState.permissionGranted) {
            SimList(savedSlots, simState.sims, simState.simsKnown, !simState.refreshing, onToggle, onAllowAll)
        } else {
            SimPermissionPrompt(savedSlots, onAllowAll, onPermissionResult)
        }
    }
}

@Composable
private fun SimPermissionPrompt(
    savedSlots: List<Int>,
    onAllowAll: () -> Unit,
    onPermissionResult: () -> Unit
) {
    val context = LocalContext.current
    var permissionDenied by rememberSaveable { mutableStateOf(false) }
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        permissionDenied = !granted
        onPermissionResult()
    }

    Spacer(modifier = Modifier.height(8.dp))
    Text(
        if (savedSlots.isEmpty()) stringResource(R.string.sms_filters_phone_access_choose)
        else stringResource(
            R.string.sms_filters_phone_access_change,
            simNames(savedSlots)
        ),
        style = MaterialTheme.typography.bodySmall
    )
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = {
            if (permissionDenied) {
                SmsPermissionHelp.openAppSettings(context)
            } else {
                permissionLauncher.launch(Manifest.permission.READ_PHONE_STATE)
            }
        }) {
            Text(
                if (permissionDenied) stringResource(R.string.sms_filters_open_settings)
                else stringResource(R.string.sms_filters_allow_phone_access)
            )
        }
        if (savedSlots.isNotEmpty()) {
            TextButton(onClick = onAllowAll) { Text(stringResource(R.string.sms_filters_receive_all_sims)) }
        }
    }
}

@Composable
private fun SimList(
    savedSlots: List<Int>,
    sims: List<FilterSimOption>,
    simsKnown: Boolean,
    enabled: Boolean,
    onToggle: (Int) -> Boolean,
    onAllowAll: () -> Unit
) {
    val presentSlots = sims.map { it.slot }
    val tickedSlots = if (savedSlots.isEmpty()) presentSlots else savedSlots

    (presentSlots + savedSlots).distinct().sorted().forEach { slot ->
        SimRow(
            label = simLabel(slot, sims.firstOrNull { it.slot == slot }, simsKnown),
            checked = slot in tickedSlots,
            enabled = enabled,
            onToggle = { onToggle(slot) }
        )
    }

    // Also shown with no active SIM, where the last saved row cannot be unticked.
    if (savedSlots.isNotEmpty() && savedSlots.none { it in presentSlots }) {
        if (simsKnown) {
            Text(
                stringResource(R.string.sms_filters_no_allowed_sim),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error
            )
        }
        TextButton(onClick = onAllowAll) { Text(stringResource(R.string.sms_filters_receive_all_sims)) }
    }
}

@Composable
private fun SimRow(label: String, checked: Boolean, enabled: Boolean, onToggle: () -> Boolean) {
    val context = LocalContext.current
    val keepOneSimMessage = stringResource(R.string.sms_filters_keep_one_sim)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .toggleable(value = checked, enabled = enabled, role = Role.Checkbox) {
                if (!onToggle()) {
                    Toast.makeText(context, keepOneSimMessage, Toast.LENGTH_LONG).show()
                }
            }
            .padding(vertical = 4.dp)
    ) {
        // The row handles the tap, so the box itself is display only.
        Checkbox(checked = checked, onCheckedChange = null, enabled = enabled)
        Spacer(modifier = Modifier.width(8.dp))
        Text(label, style = MaterialTheme.typography.bodyMedium)
    }
}

// "SIM 2 · Smart", "SIM 2", or "SIM 2 (not in this device)" for a saved slot.
@Composable
private fun simLabel(slot: Int, sim: FilterSimOption?, simsKnown: Boolean): String = when {
    sim == null && simsKnown -> stringResource(R.string.sms_filters_sim_not_in_device, slot + 1)
    sim?.carrier != null -> stringResource(R.string.sms_filters_sim_carrier, slot + 1, sim.carrier)
    else -> stringResource(R.string.sms_filters_sim, slot + 1)
}

@Composable
private fun matchTypeLabel(type: SMSFilterRule.MatchType): String = stringResource(
    when (type) {
        SMSFilterRule.MatchType.EXACT -> R.string.sms_filters_match_exact
        SMSFilterRule.MatchType.STARTS_WITH -> R.string.sms_filters_match_starts_with
        SMSFilterRule.MatchType.ENDS_WITH -> R.string.sms_filters_match_ends_with
        SMSFilterRule.MatchType.CONTAINS -> R.string.sms_filters_match_contains
    }
)

@Composable
private fun filterTargetLabel(target: SMSFilterRule.FilterTarget): String = stringResource(
    when (target) {
        SMSFilterRule.FilterTarget.SENDER -> R.string.sms_filters_target_sender
        SMSFilterRule.FilterTarget.MESSAGE -> R.string.sms_filters_target_message
        SMSFilterRule.FilterTarget.BOTH -> R.string.sms_filters_target_either
    }
)

/** "Sender contains this text", or only "Sender" for a rule without a match type. */
@Composable
private fun ruleDescription(rule: SMSFilterRule): String {
    val target = stringResource(
        when (rule.filterTarget) {
            SMSFilterRule.FilterTarget.SENDER -> R.string.sms_filters_rule_sender
            SMSFilterRule.FilterTarget.MESSAGE -> R.string.sms_filters_rule_message
            SMSFilterRule.FilterTarget.BOTH -> R.string.sms_filters_rule_either
        }
    )
    val text = when (rule.matchType) {
        SMSFilterRule.MatchType.EXACT -> stringResource(R.string.sms_filters_rule_exact, target)
        SMSFilterRule.MatchType.STARTS_WITH -> stringResource(R.string.sms_filters_rule_starts_with, target)
        SMSFilterRule.MatchType.ENDS_WITH -> stringResource(R.string.sms_filters_rule_ends_with, target)
        SMSFilterRule.MatchType.CONTAINS -> stringResource(R.string.sms_filters_rule_contains, target)
        null -> target
    }
    return if (rule.caseSensitive) stringResource(R.string.sms_filters_rule_case_sensitive, text) else text
}

@Composable
private fun FilterRuleRow(
    rule: SMSFilterRule,
    outcome: Outcome,
    onEdit: () -> Unit,
    onDelete: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onEdit)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        when (outcome) {
            Outcome.FORWARDS_ONLY_MATCHES -> Icon(
                Icons.Outlined.ArrowCircleRight,
                contentDescription = stringResource(R.string.sms_filters_forwarded),
                tint = StatusColors.success,
                modifier = Modifier.padding(end = 16.dp)
            )
            Outcome.FORWARDS_ALL_EXCEPT_MATCHES -> Icon(
                Icons.Default.Block,
                contentDescription = stringResource(R.string.sms_filters_not_forwarded),
                tint = StatusColors.error,
                modifier = Modifier.padding(end = 16.dp)
            )
            else -> Unit
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = rule.pattern ?: "",
                fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.bodyLarge
            )
            Text(
                text = ruleDescription(rule),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        IconButton(onClick = onDelete) {
            Icon(
                Icons.Default.Delete,
                contentDescription = stringResource(R.string.sms_filters_delete_rule),
                tint = MaterialTheme.colorScheme.error
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterRuleDialog(
    rule: SMSFilterRule?,
    onConfirm: (SMSFilterRule) -> Unit,
    onDismiss: () -> Unit
) {
    var pattern by remember(rule) { mutableStateOf(rule?.pattern ?: "") }
    var matchType by remember(rule) {
        mutableStateOf(rule?.matchType ?: SMSFilterRule.MatchType.CONTAINS)
    }
    var filterTarget by remember(rule) {
        mutableStateOf(rule?.filterTarget ?: SMSFilterRule.FilterTarget.SENDER)
    }
    var caseSensitive by remember(rule) { mutableStateOf(rule?.caseSensitive ?: false) }
    var matchTypeExpanded by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                if (rule == null) stringResource(R.string.sms_filters_add_rule_title)
                else stringResource(R.string.sms_filters_edit_rule_title)
            )
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    stringResource(R.string.sms_filters_filter_target),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                FilterTargetChoice(filterTarget) { filterTarget = it }

                ExposedDropdownMenuBox(
                    expanded = matchTypeExpanded,
                    onExpandedChange = { matchTypeExpanded = !matchTypeExpanded }
                ) {
                    OutlinedTextField(
                        value = matchTypeLabel(matchType),
                        onValueChange = {},
                        readOnly = true,
                        label = { Text(stringResource(R.string.sms_filters_match_type)) },
                        trailingIcon = {
                            ExposedDropdownMenuDefaults.TrailingIcon(expanded = matchTypeExpanded)
                        },
                        modifier = Modifier.menuAnchor().fillMaxWidth()
                    )
                    ExposedDropdownMenu(
                        expanded = matchTypeExpanded,
                        onDismissRequest = { matchTypeExpanded = false }
                    ) {
                        SMSFilterRule.MatchType.values().forEach { type ->
                            DropdownMenuItem(
                                text = { Text(matchTypeLabel(type)) },
                                onClick = {
                                    matchType = type
                                    matchTypeExpanded = false
                                }
                            )
                        }
                    }
                }

                OutlinedTextField(
                    value = pattern,
                    onValueChange = { pattern = it },
                    label = {
                        Text(
                            stringResource(
                                if (filterTarget == SMSFilterRule.FilterTarget.SENDER) R.string.sms_filters_sender_text
                                else R.string.sms_filters_text_to_find
                            )
                        )
                    },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .toggleable(value = caseSensitive, role = Role.Switch) { caseSensitive = it }
                        .heightIn(min = 48.dp)
                ) {
                    Text(
                        stringResource(R.string.sms_filters_case_sensitive),
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.weight(1f)
                    )
                    Switch(checked = caseSensitive, onCheckedChange = null)
                }

                Surface(
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    contentColor = MaterialTheme.colorScheme.onSurface,
                    shape = MaterialTheme.shapes.small,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        rulePreview(pattern.trim(), matchType, filterTarget, caseSensitive),
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    onConfirm(SMSFilterRule(pattern.trim(), matchType, filterTarget, caseSensitive))
                },
                enabled = pattern.isNotBlank()
            ) { Text(stringResource(R.string.sms_filters_save)) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.sms_filters_cancel)) }
        }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterTargetChoice(
    selected: SMSFilterRule.FilterTarget,
    onSelect: (SMSFilterRule.FilterTarget) -> Unit
) {
    val targets = SMSFilterRule.FilterTarget.values()
    // Three buttons in one row cut their words off with large text or on a narrow screen
    if (LocalDensity.current.fontScale > 1.1f || LocalConfiguration.current.screenWidthDp < 360) {
        Column(modifier = Modifier.selectableGroup()) {
            targets.forEach { target ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .selectable(selected == target, role = Role.RadioButton) { onSelect(target) }
                        .heightIn(min = 48.dp)
                ) {
                    RadioButton(selected = selected == target, onClick = null)
                    Spacer(modifier = Modifier.width(12.dp))
                    Text(filterTargetLabel(target), style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
        return
    }
    SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
        targets.forEachIndexed { index, target ->
            SegmentedButton(
                selected = selected == target,
                onClick = { onSelect(target) },
                shape = SegmentedButtonDefaults.itemShape(index, targets.size),
                // No tick, to leave room for the words
                icon = {},
                label = {
                    Text(
                        filterTargetLabel(target),
                        fontWeight = if (selected == target) FontWeight.SemiBold else null,
                        maxLines = 1
                    )
                }
            )
        }
    }
}

/** "Matches when the sender contains 55501.", with the text of the rule in bold. */
@Composable
private fun rulePreview(
    pattern: String,
    matchType: SMSFilterRule.MatchType,
    target: SMSFilterRule.FilterTarget,
    caseSensitive: Boolean
): AnnotatedString {
    if (pattern.isEmpty()) return AnnotatedString(stringResource(R.string.sms_filters_preview_empty))
    val place = stringResource(
        when (target) {
            SMSFilterRule.FilterTarget.SENDER -> R.string.sms_filters_preview_sender
            SMSFilterRule.FilterTarget.MESSAGE -> R.string.sms_filters_preview_message
            SMSFilterRule.FilterTarget.BOTH -> R.string.sms_filters_preview_either
        }
    )
    val sentence = when (matchType) {
        SMSFilterRule.MatchType.EXACT ->
            if (caseSensitive) R.string.sms_filters_preview_exact_case else R.string.sms_filters_preview_exact
        SMSFilterRule.MatchType.STARTS_WITH ->
            if (caseSensitive) R.string.sms_filters_preview_starts_with_case else R.string.sms_filters_preview_starts_with
        SMSFilterRule.MatchType.ENDS_WITH ->
            if (caseSensitive) R.string.sms_filters_preview_ends_with_case else R.string.sms_filters_preview_ends_with
        SMSFilterRule.MatchType.CONTAINS ->
            if (caseSensitive) R.string.sms_filters_preview_contains_case else R.string.sms_filters_preview_contains
    }
    // A mark that no one can type holds the place of the text, so only that part turns bold
    val parts = stringResource(sentence, place, PATTERN_MARK).split(PATTERN_MARK, limit = 2)
    return buildAnnotatedString {
        append(parts[0])
        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(pattern) }
        append(parts.getOrElse(1) { "" })
    }
}

private const val PATTERN_MARK = "\u0000"
