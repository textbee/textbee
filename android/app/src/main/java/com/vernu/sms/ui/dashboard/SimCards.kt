package com.vernu.sms.ui.dashboard

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AirplanemodeActive
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.vernu.sms.helpers.SimProblem
import com.vernu.sms.helpers.SimReport
import com.vernu.sms.helpers.SimRow
import com.vernu.sms.helpers.SimSection
import java.util.Locale

// The red and amber of the theme are too light for small text
private class SimColors(val red: Color, val amber: Color, val action: Color, val amberFill: Color)

private val LightSimColors = SimColors(Color(0xFFB91C1C), Color(0xFF92400E), Color(0xFFB45309), Color(0xFFFEF3E2))
private val DarkSimColors = SimColors(Color(0xFFF87171), Color(0xFFFBBF24), Color(0xFFE08A3C), Color(0xFF3A3222))

@Composable
private fun simColors() =
    if (MaterialTheme.colorScheme.surface.luminance() > 0.5f) LightSimColors else DarkSimColors

private fun SimColors.of(problem: SimProblem) = if (problem.blocksSending) red else amber

/** The SIMs of this phone, with what stops them from sending. Emits nothing when there is nothing sure to show. */
@Composable
internal fun SimCardsSection(section: SimSection) {
    var openKey by rememberSaveable { mutableStateOf<String?>(null) }
    val rows = (section as? SimSection.Cards)?.rows.orEmpty()
    val open = rows.find { it.key == openKey }
    // The SIM left the phone, so its popup goes too. Loading is not an answer yet.
    LaunchedEffect(section) {
        if (section != SimSection.Loading && open == null) openKey = null
    }
    if (section !is SimSection.Cards && section != SimSection.NoSim) return

    val context = LocalContext.current
    // Own gap, so the label sits close to its card
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = "SIM Cards",
            style = MaterialTheme.typography.labelLarge,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(start = 4.dp)
        )
        FlatCard {
            if (section == SimSection.NoSim) {
                SectionMessage(
                    icon = Icons.Outlined.WarningAmber,
                    tint = simColors().red,
                    title = "No active SIM",
                    detail = "Put in a SIM, or turn it on in settings",
                    onAction = { openSimSettings(context) }
                )
            }
            if (section is SimSection.Cards && section.airplaneMode) {
                SectionMessage(
                    icon = Icons.Outlined.AirplanemodeActive,
                    tint = simColors().amber,
                    title = "Airplane mode is on",
                    detail = "Messages may fail until you turn it off",
                    onAction = { openFirst(context, Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS)) }
                )
                if (rows.isNotEmpty()) HorizontalDivider(thickness = 1.dp, color = hairlineColor())
            }
            rows.forEachIndexed { index, row ->
                key(row.key) {
                    if (index > 0) InsetDivider()
                    SimCardRow(row, onClick = { openKey = row.key })
                }
            }
        }
    }
    if (open != null) SimDetailsDialog(open, severalSims = rows.size > 1, onClose = { openKey = null })
}

/** One message for the whole phone. The button moves below the text when the font is large. */
@Composable
private fun SectionMessage(icon: ImageVector, tint: Color, title: String, detail: String, onAction: () -> Unit) {
    val text = @Composable {
        Column {
            Text(title, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    val button = @Composable {
        TextButton(onClick = onAction) { Text("Open settings", color = simColors().action) }
    }
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 18.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(10.dp))
        if (LocalDensity.current.fontScale > 1.3f) {
            Column(Modifier.weight(1f)) { text(); button() }
        } else {
            Box(Modifier.weight(1f)) { text() }
            button()
        }
    }
}

@Composable
private fun SimCardRow(row: SimRow, onClick: () -> Unit) {
    val colors = simColors()
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val dim = if (row.dimmed) 0.55f else 1f
    Row(
        // One target for the whole row, read as one sentence
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClickLabel = "Show SIM details", role = Role.Button, onClick = onClick)
            .heightIn(min = 52.dp)
            .padding(start = 18.dp, end = 19.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        row.sim?.let {
            SimGlyph(it, height = 20.dp, tint = quiet, modifier = Modifier.alpha(dim))
            Spacer(Modifier.width(10.dp))
        }
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            Text(
                text = rowTitle(row),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.alpha(dim)
            )
            row.problem?.let {
                Text(it.rowText, style = MaterialTheme.typography.bodySmall, color = colors.of(it))
            }
        }
        if (row.problem == SimProblem.NO_SERVICE) {
            SignalBars(level = null, tint = colors.amber)
        } else if (row.problem == null && row.dimmed) {
            SignalBars(level = 0, tint = quiet, modifier = Modifier.alpha(dim).clearAndSetSemantics {})
        } else if (row.problem == null && row.signalLevel != null) {
            SignalBars(level = row.signalLevel, tint = quiet)
        }
        Spacer(Modifier.width(13.dp))
        val problem = row.problem
        Icon(
            imageVector = when {
                problem == null -> Icons.Outlined.Info
                problem == SimProblem.PIN_LOCKED || problem == SimProblem.PUK_LOCKED -> Icons.Outlined.Lock
                else -> Icons.Outlined.WarningAmber
            },
            contentDescription = null,
            tint = problem?.let { colors.of(it) } ?: quiet,
            modifier = Modifier.size(18.dp)
        )
    }
}

private fun rowTitle(row: SimRow): String =
    row.slot?.let { SimReport.slotLabel(it, row.name) } ?: row.name ?: "SIM"

@Composable
private fun SimDetailsDialog(row: SimRow, severalSims: Boolean, onClose: () -> Unit) {
    val context = LocalContext.current
    val colors = simColors()
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    AlertDialog(
        onDismissRequest = onClose,
        containerColor = MaterialTheme.colorScheme.surface,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                row.sim?.let {
                    SimGlyph(it, height = 26.dp, tint = MaterialTheme.colorScheme.onSurface)
                    Spacer(Modifier.width(12.dp))
                }
                Column(Modifier.semantics(mergeDescendants = true) { heading() }) {
                    Text(
                        row.sim?.let { "SIM $it" } ?: row.name ?: "SIM",
                        style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold
                    )
                    val below = if (row.sim != null) row.name else "SIM position not reported"
                    if (below != null) Text(below, style = MaterialTheme.typography.bodySmall, color = quiet)
                }
            }
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                row.problem?.let { problem ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .background(
                                if (problem.blocksSending) colors.red.copy(alpha = 0.1f) else colors.amberFill,
                                RoundedCornerShape(12.dp)
                            )
                            .padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 10.dp)
                    ) {
                        Text(problem.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = colors.of(problem))
                        Text(problem.fix, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface)
                        if (problem == SimProblem.NO_SERVICE) {
                            TextButton(
                                onClick = { openNetworkSettings(context, row.subscriptionId, severalSims) },
                                contentPadding = PaddingValues(0.dp)
                            ) { Text("Open network settings", color = colors.action) }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                }
                if (row.problem == null && !row.dimmed && row.signalLevel != null) {
                    Fact("Signal") {
                        SignalBars(level = row.signalLevel, tint = MaterialTheme.colorScheme.onSurface)
                        if (row.inService) {
                            Spacer(Modifier.width(7.dp))
                            FactValue("In service")
                        }
                    }
                }
                row.esim?.let { Fact("Type") { FactValue(if (it) "eSIM" else "Physical SIM") } }
                countryName(row.countryIso)?.let { Fact("Country") { FactValue(it) } }
                if (row.roaming) Fact("Roaming") { FactValue("Yes") }
                // A locked or broken card has no subscription, and nothing can send from it
                if (row.subscriptionId != null) ApiFields(row.slot, row.subscriptionId)
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text("Close", color = colors.action) } }
    )
}

@Composable
private fun Fact(label: String, value: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.weight(1f))
        value()
    }
}

@Composable
private fun FactValue(text: String) =
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)

@Composable
private fun ApiFields(slot: Int?, subscriptionId: Int) {
    var older by rememberSaveable { mutableStateOf(false) }
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    HorizontalDivider(Modifier.padding(top = 10.dp, bottom = 12.dp), thickness = 1.dp, color = hairlineColor())
    Text(
        "Choose this SIM in the API",
        style = MaterialTheme.typography.labelLarge, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = quiet
    )
    if (slot != null) {
        ApiField(SimReport.simRequestField(slot), "1 is SIM 1, 2 is SIM 2", slot, MaterialTheme.colorScheme.onSurface)
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClickLabel = if (older) "Hide" else "Show", role = Role.Button) { older = !older }
            .heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text("Older fields", style = MaterialTheme.typography.bodySmall, fontSize = 13.sp, color = quiet, modifier = Modifier.weight(1f))
        Icon(
            if (older) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
            contentDescription = null, tint = quiet, modifier = Modifier.padding(end = 13.dp).size(18.dp)
        )
    }
    if (!older) return
    if (slot != null) {
        ApiField(SimReport.slotRequestField(slot), "Still works, but counts from 0: 0 is SIM 1, 1 is SIM 2", slot, quiet)
    }
    // No copy button: this id is the one way to reach the wrong SIM
    Text("simSubscriptionId: $subscriptionId", style = codeStyle(quiet), modifier = Modifier.padding(top = 8.dp))
    Row(Modifier.padding(top = 2.dp)) {
        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = simColors().amber, modifier = Modifier.padding(top = 1.dp).size(14.dp))
        Spacer(Modifier.width(8.dp))
        Text(
            "Not recommended. After a SIM swap this ID can change, and messages can go out from the wrong SIM.",
            style = MaterialTheme.typography.bodySmall, color = simColors().amber
        )
    }
}

/** Shows exactly what it copies, without the quotes, so the two can never name different SIMs. */
@Composable
private fun ApiField(field: String, note: String, slot: Int, color: Color) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val shown = field.replace("\"", "")
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(shown, style = codeStyle(color))
            Text(note, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        IconButton(onClick = {
            clipboard.setText(AnnotatedString(field))
            Toast.makeText(context, "Copied for SIM ${slot + 1}", Toast.LENGTH_SHORT).show()
        }) {
            Icon(
                Icons.Outlined.ContentCopy, contentDescription = "Copy $shown",
                tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(15.dp)
            )
        }
    }
}

@Composable
private fun codeStyle(color: Color): TextStyle =
    MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, fontFamily = FontFamily.Monospace, color = color)

private val SimOutline: ImageVector = ImageVector.Builder(
    name = "SimOutline", defaultWidth = 20.dp, defaultHeight = 26.dp, viewportWidth = 20f, viewportHeight = 26f
).addPath(
    pathData = addPathNodes("M3.5 1h8.3L19 8.2v14.3a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 1 22.5v-19A2.5 2.5 0 0 1 3.5 1z"),
    stroke = SolidColor(Color.Black),
    strokeLineWidth = 1.35f
).build()

/** A small SIM card with its number. The text beside it already says the number. */
@Composable
private fun SimGlyph(number: Int, height: Dp, tint: Color, modifier: Modifier = Modifier) {
    Box(
        modifier.size(width = height * (20f / 26f), height = height).clearAndSetSemantics {},
        contentAlignment = Alignment.Center
    ) {
        Icon(SimOutline, contentDescription = null, tint = tint, modifier = Modifier.fillMaxSize())
        // Sized by the card, not by the font setting, so it always fits
        val size = with(LocalDensity.current) { (height * 0.42f).toSp() }
        Text(
            "$number",
            style = TextStyle(fontSize = size, lineHeight = size, fontWeight = FontWeight.SemiBold, color = tint),
            modifier = Modifier.padding(top = height * 0.12f)
        )
    }
}

/** Four bars. A null [level] draws them crossed out. */
@Composable
private fun SignalBars(level: Int?, tint: Color, modifier: Modifier = Modifier) {
    val spoken = if (level == null) null else "Signal $level of 4"
    Canvas(
        modifier.size(18.dp, 13.dp).then(
            if (spoken != null) Modifier.semantics { contentDescription = spoken } else Modifier
        )
    ) {
        val unit = size.width / 18f
        listOf(4f, 7f, 10f, 13f).forEachIndexed { i, h ->
            drawRoundRect(
                color = tint.copy(alpha = if (level != null && i < level) 1f else if (level == null) 0.35f else 0.25f),
                topLeft = Offset(i * 4.8f * unit, (13f - h) * unit),
                size = Size(3f * unit, h * unit),
                cornerRadius = CornerRadius(unit)
            )
        }
        if (level == null) {
            drawLine(tint, Offset(1.5f * unit, unit), Offset(16.5f * unit, 12f * unit), strokeWidth = 1.6f * unit, cap = StrokeCap.Round)
        }
    }
}

private fun countryName(iso: String?): String? =
    iso?.takeIf { it.length == 2 }?.let { Locale("", it).displayCountry }?.takeIf { it.isNotBlank() }

private fun openSimSettings(context: Context) =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) openFirst(context, Intent(Settings.ACTION_MANAGE_ALL_SIM_PROFILES_SETTINGS))
    else openFirst(context)

/**
 * The page names its SIM through EXTRA_SUB_ID. Without it Android picks a SIM,
 * and the owner could change the healthy one, so the general page opens then.
 */
private fun openNetworkSettings(context: Context, subscriptionId: Int?, severalSims: Boolean) {
    val id = SimReport.usableSubscriptionId(subscriptionId)
    val page = Intent(Settings.ACTION_NETWORK_OPERATOR_SETTINGS)
    when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && id != null -> openFirst(context, page.putExtra(Settings.EXTRA_SUB_ID, id))
        !severalSims -> openFirst(context, page)
        else -> openFirst(context)
    }
}

/** Opens the first page this phone has, then falls back to the general ones. */
private fun openFirst(context: Context, vararg pages: Intent) {
    for (page in pages.toList() + Intent(Settings.ACTION_WIRELESS_SETTINGS) + Intent(Settings.ACTION_SETTINGS)) {
        try {
            if (context !is Activity) page.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(page)
            return
        } catch (e: Exception) {
            // Not on this phone, or not open to apps: try the next one
        }
    }
}
