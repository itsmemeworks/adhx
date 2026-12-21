package com.adhx.share.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.adhx.share.data.ConnectionStore
import com.adhx.share.net.AdhxApi
import com.adhx.share.net.ApiResult
import com.adhx.share.net.SendPerson
import com.adhx.share.share.NoteField

enum class SaveAudience(val label: String, val hint: String) {
    MINE("Just for me", "Your save and note stay private."),
    FRIEND("One friend", "Only this friend gets the post and message. Your save stays private."),
    EVERYONE("Everyone", "Everyone here can see your save and any note you add."),
}

data class AudienceDraft(
    val audience: SaveAudience,
    val to: String? = null,
    val words: String = "",
    val touched: Boolean = false,
) {
    val ready: Boolean get() = audience != SaveAudience.FRIEND || !to.isNullOrBlank()
    val isPrivate: Boolean get() = audience != SaveAudience.EVERYONE
    val choice: Boolean? get() = isPrivate.takeIf { touched || isPrivate }
    fun audience(next: SaveAudience) = if (next == audience) copy(touched = true) else AudienceDraft(next, touched = true)
    fun recipient(name: String) = if (audience != SaveAudience.FRIEND || to == name) this else copy(to = name, words = "")
}

/** Only look up the directory after an explicit One friend tap. */
@Composable
fun SaveAudiencePicker(draft: AudienceDraft, change: (AudienceDraft) -> Unit, withNote: Boolean = false) {
    val context = LocalContext.current
    var people by remember { mutableStateOf<List<SendPerson>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    var menu by remember { mutableStateOf(false) }
    val friend = draft.audience == SaveAudience.FRIEND
    LaunchedEffect(friend, retry) {
        if (!friend || people != null) return@LaunchedEffect
        failed = false
        val store = ConnectionStore.get(context)
        val connection = store.current()
        val answer = connection?.let { AdhxApi(it).recipients() }
        if (connection != null && connection.sameCredential(store.current()) && answer is ApiResult.Ok && answer.value.direct) {
            people = answer.value.people
        } else failed = true
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            SaveAudience.entries.forEach { audience ->
                val active = draft.audience == audience
                Text(audience.label, fontSize = 14.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center,
                    color = if (active) Color.Black else AdhxColors.Ink,
                    modifier = Modifier.weight(1f).clip(RoundedCornerShape(14.dp))
                        .background(if (active) AdhxColors.Accent else AdhxColors.Raised)
                        .selectable(active, role = Role.RadioButton, onClick = { menu = false; change(draft.audience(audience)) })
                        .padding(horizontal = 3.dp, vertical = 15.dp))
            }
        }
        if (friend) {
            when {
                failed -> OutlineButton("Retry loading friends", onClick = { retry++ })
                people == null -> Text("Finding friends…", color = AdhxColors.InkSoft)
                people?.isEmpty() == true -> Text("Invite a friend from Settings first.", color = AdhxColors.InkSoft)
                else -> Box {
                    Text(draft.to?.let { "@$it  ▾" } ?: "Choose a friend  ▾", fontSize = 16.sp,
                        color = AdhxColors.Ink, fontWeight = FontWeight.SemiBold, overflow = TextOverflow.Ellipsis, maxLines = 1,
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(AdhxColors.Bg)
                            .clickable(role = Role.Button) { menu = true }.padding(14.dp))
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false },
                        containerColor = AdhxColors.Surface, modifier = Modifier.heightIn(max = 320.dp)) {
                        people.orEmpty().forEach { p ->
                            DropdownMenuItem(text = { Text(p.label + " · @" + p.username, color = AdhxColors.Ink) },
                                onClick = { change(draft.recipient(p.username)); menu = false })
                        }
                    }
                }
            }
        }
        Text(draft.audience.hint, color = AdhxColors.InkSoft, fontSize = 14.sp, lineHeight = 19.sp)
        if (draft.ready && (friend || withNote)) {
            NoteField(draft.words, { change(draft.copy(words = it)) }, draft.isPrivate, friend)
        }
    }
}
