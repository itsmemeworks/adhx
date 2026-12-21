package com.adhx.share.main

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.adhx.share.data.ConnectionStore
import com.adhx.share.net.AdhxApi
import com.adhx.share.net.ApiResult
import com.adhx.share.net.WelcomePick
import com.adhx.share.net.WelcomeVideo
import com.adhx.share.ui.AdhxColors
import com.adhx.share.ui.SerifFamily
import kotlinx.coroutines.delay

internal data class PickedVideo(val video: WelcomeVideo, val words: String = "") {
    val payload get() = WelcomePick(video.platform, video.id, words.trim().take(140).ifEmpty { null })
}

/** Kept on the calling card, separately for each request. Search only
 * while open and never attach a note to the next result at the same index. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun WelcomePicker(value: List<PickedVideo>, enabled: Boolean, change: (List<PickedVideo>) -> Unit) {
    var open by remember { mutableStateOf(false) }
    TextButton(modifier = Modifier.fillMaxWidth(), enabled = enabled, onClick = { open = true }) {
        Text("Pick a personal welcome", color = AdhxColors.Ink, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.weight(1f))
        Text(value.size.toString() + "/3", color = AdhxColors.Accent)
    }
    if (!open) return
    val context = LocalContext.current
    val store = remember(context) { ConnectionStore.get(context) }
    val account = remember { store.current() } ?: return
    var query by remember { mutableStateOf("") }
    var videos by remember { mutableStateOf<List<WelcomeVideo>?>(null) }
    var failure by remember { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    val full = value.size >= 3
    LaunchedEffect(query, retry, full) {
        if (full) return@LaunchedEffect
        videos = null
        failure = false
        if (query.isNotEmpty()) delay(150)
        val result = AdhxApi(account).welcomeVideos(query)
        if (account.sameCredential(store.current()) && result is ApiResult.Ok) videos = result.value.picks
        else failure = true
    }
    ModalBottomSheet(onDismissRequest = { open = false }, containerColor = AdhxColors.Surface,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding().imePadding().padding(horizontal = 20.dp).padding(bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Pick up to three", fontFamily = SerifFamily, fontSize = 30.sp, color = AdhxColors.Ink, modifier = Modifier.weight(1f))
                TextButton(onClick = { open = false }) { Text("Done", color = AdhxColors.Accent) }
            }
            Text("These shared clips play first, in order. Only the person who joins sees your messages.",
                color = AdhxColors.InkSoft, fontSize = 14.sp)
            if (!full) OutlinedTextField(query, { query = it.take(120) }, label = { Text("Search your shared videos") },
                singleLine = true, modifier = Modifier.fillMaxWidth())
            LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(value, key = { "chosen:" + it.video.key }) { choice ->
                    Column(Modifier.clip(RoundedCornerShape(18.dp)).background(AdhxColors.Raised).padding(10.dp)) {
                        ClipRow(choice.video, account.server, "Remove", value.indexOf(choice) + 1) {
                            change(value.filterNot { it.video.key == choice.video.key })
                        }
                        OutlinedTextField(choice.words, { words ->
                            change(value.map { if (it.video.key == choice.video.key) it.copy(words = words.take(140)) else it })
                        }, label = { Text("Why you picked it (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    }
                }
                if (!full) {
                    val remaining = videos.orEmpty().filter { video -> value.none { it.video.key == video.key } }
                    when {
                        failure -> item { TextButton(onClick = { retry++ }) { Text("Retry loading videos", color = AdhxColors.Accent) } }
                        videos == null -> item { Text("Finding clips…", color = AdhxColors.InkSoft) }
                        remaining.isEmpty() -> item { Text("No more shared clips here. Try a different search.", color = AdhxColors.InkSoft) }
                        else -> items(remaining, key = { it.key }) { video ->
                            ClipRow(video, account.server, "Add") {
                                if (value.size < 3 && value.none { it.video.key == video.key }) change(value + PickedVideo(video))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ClipRow(clip: WelcomeVideo, server: String, action: String, position: Int? = null, onClick: () -> Unit) {
    Row(modifier = Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = action, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (position != null) Text(position.toString(), color = AdhxColors.Accent)
        AsyncImage(model = AdhxApi.resolve(server, clip.poster)?.toString(), contentDescription = null, contentScale = ContentScale.Crop,
            modifier = Modifier.size(46.dp, 60.dp).clip(RoundedCornerShape(10.dp)).background(AdhxColors.Plate))
        Column(Modifier.weight(1f)) {
            Text(clip.author, color = AdhxColors.Ink, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(clip.text, color = AdhxColors.InkSoft, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Text(action, color = AdhxColors.Accent, fontWeight = FontWeight.SemiBold)
    }
}
