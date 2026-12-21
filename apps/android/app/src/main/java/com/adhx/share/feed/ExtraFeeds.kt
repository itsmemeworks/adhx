package com.adhx.share.feed

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.adhx.share.net.AdhxApi
import com.adhx.share.net.FeedMode
import com.adhx.share.ui.AdhxColors
import com.adhx.share.ui.PrimaryButton
import com.adhx.share.ui.Segmented
import com.adhx.share.ui.SerifFamily

@Composable
internal fun ExtraFeeds(mode: String, select: (String) -> Unit) {
    val views = listOf(FeedMode.SENT, FeedMode.WEEKLY)
    Segmented(listOf("Sent to me", "Weekly highlights"), selected = views.indexOf(mode),
        onSelect = { select(views[it]) }, background = AdhxColors.Bg, fontSize = 14, modifier = Modifier.fillMaxWidth())
}

@Composable
internal fun ExtraHeader(ui: FeedUi, feed: FeedViewModel, server: String, page: Int, play: (String) -> Unit) {
    var search by remember { mutableStateOf(false) }
    var query by remember(ui.sentQuery) { mutableStateOf(ui.sentQuery) }
    val post = ui.items.getOrNull(page)
    val weekly = ui.mode == FeedMode.WEEKLY
    val sent = ui.mode == FeedMode.SENT
    val welcome = ui.mode == FeedMode.NEW && post?.whyReasons?.firstOrNull()?.welcome != null
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (weekly || sent) {
            Row(Modifier.clip(RoundedCornerShape(28.dp)).background(AdhxColors.Bg.copy(alpha = .88f)),
                verticalAlignment = Alignment.CenterVertically) {
                Text("‹ Home", fontSize = 14.sp, color = AdhxColors.InkSoft,
                    modifier = Modifier.clickable(role = Role.Button) { feed.setMode(FeedMode.NEW) }.padding(14.dp))
                if (sent) {
                    Text(ui.sentQuery.ifEmpty { "Search Sent to me" }, fontWeight = FontWeight.SemiBold,
                        color = AdhxColors.Ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clickable(role = Role.Button) { query = ui.sentQuery; search = true }.padding(14.dp))
                } else {
                    Text("Weekly highlights · " + (page + 1).coerceAtMost(ui.items.size) + "/" + ui.items.size,
                        color = AdhxColors.Ink, modifier = Modifier.padding(end = 14.dp), fontSize = 14.sp)
                }
            }
        } else if (welcome && post != null) {
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(AdhxColors.Bg.copy(alpha = .88f))
                .padding(6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                val label = post.headline ?: "Picked for you"
                val picks = ui.items.take(3).filter { it.whyReasons.firstOrNull()?.welcome != null }
                Text(if (picks.size > 1 && label.endsWith(" picked this for you"))
                    label.removeSuffix(" picked this for you") + " picked these for you" else label,
                    color = AdhxColors.Ink, fontSize = 14.sp,
                    fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(start = 6.dp))
                picks.forEach { clip ->
                    val position = clip.whyReasons.firstOrNull()?.welcome ?: return@forEach
                    val active = post.key == clip.key
                    val shape = RoundedCornerShape(10.dp)
                    AsyncImage(model = clip.media.firstOrNull()?.posterUrl?.let { AdhxApi.resolve(server, it)?.toString() },
                        contentDescription = "Play pick $position", contentScale = ContentScale.Crop,
                        modifier = Modifier.size(46.dp).clip(shape).background(AdhxColors.Plate)
                            .border(2.dp, if (active) AdhxColors.Accent else Color.Transparent, shape)
                            .clickable(role = Role.Button) { play(clip.key) }.semantics { selected = active })
                }
            }
        }
        if (ui.hasDelivery) {
            PrimaryButton("New in Sent to me", onClick = { feed.setMode(FeedMode.SENT) }, enabled = !ui.loading)
        }
    }
    if (search) {
        AlertDialog(onDismissRequest = { search = false }, containerColor = AdhxColors.Surface,
            title = { Text("Sent to me", fontFamily = SerifFamily, color = AdhxColors.Ink) },
            text = {
                OutlinedTextField(query, onValueChange = { query = it.take(120) },
                    label = { Text("Friend, message or post") }, singleLine = true)
            },
            confirmButton = { TextButton(onClick = { search = false; feed.searchSent(query) }) {
                Text(if (query.isBlank()) "Show all" else "Search", color = AdhxColors.Accent)
            } },
            dismissButton = { TextButton(onClick = { search = false }) { Text("Cancel", color = AdhxColors.Ink) } })
    }
}

@Composable
internal fun ExtraFeedEnd(ui: FeedUi, feed: FeedViewModel) {
    val sent = ui.mode == FeedMode.SENT
    val empty = ui.items.isEmpty()
    Column(Modifier.fillMaxSize().background(AdhxColors.Bg).padding(horizontal = 28.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(when {
            empty && ui.sentQuery.isNotEmpty() -> "No matches"
            empty -> "Nothing here yet"
            sent -> "That’s everything sent to you"
            else -> "That’s your week"
        }, fontFamily = SerifFamily, fontSize = 32.sp, lineHeight = 36.sp, color = AdhxColors.Ink, textAlign = TextAlign.Center)
        if (empty) Text(when {
            ui.sentQuery.isNotEmpty() -> "Try a different name, message or post."
            sent -> "Posts friends send you stay here, even after you watch."
            else -> "When friends share posts, see up to seven from the last seven days here."
        }, color = AdhxColors.InkSoft, textAlign = TextAlign.Center)
        if (ui.sentQuery.isNotEmpty()) TextButton(onClick = { feed.searchSent("") }) { Text("Clear search", color = AdhxColors.Accent) }
        PrimaryButton("Back to Home", onClick = { feed.setMode(FeedMode.NEW) })
    }
}
