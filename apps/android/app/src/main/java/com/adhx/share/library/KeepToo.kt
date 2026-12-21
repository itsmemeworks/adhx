package com.adhx.share.library

import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.adhx.share.data.ConnectionStore
import com.adhx.share.data.HistoryStore
import com.adhx.share.data.HistoryWriteException
import com.adhx.share.data.SettingsPrefs
import com.adhx.share.feed.Privacy
import com.adhx.share.net.AdhxApi
import com.adhx.share.net.ApiResult
import com.adhx.share.net.PhonePost
import com.adhx.share.ui.AdhxColors
import com.adhx.share.ui.AudienceDraft
import com.adhx.share.ui.PrimaryButton
import com.adhx.share.ui.SaveAudience
import com.adhx.share.ui.SaveAudiencePicker
import com.adhx.share.ui.SerifFamily
import com.adhx.share.work.SaveQueue

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun KeepChoice(post: PhonePost, onDismiss: () -> Unit, onSave: (AudienceDraft) -> Unit) {
    val context = LocalContext.current
    var draft by remember(post.key) {
        val privateDefault = SettingsPrefs.get(context).privateDefault
            ?: (ConnectionStore.get(context).current()?.key?.startsWith("g1_") == true)
        val startPrivate = post.directOnly || post.whyReasons.firstOrNull()?.welcome != null || privateDefault
        mutableStateOf(AudienceDraft(if (startPrivate) SaveAudience.MINE else SaveAudience.EVERYONE))
    }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = AdhxColors.Surface) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text("Save to ADHX", fontFamily = SerifFamily, fontSize = 32.sp, color = AdhxColors.Ink)
            if (post.directOnly) {
                Text("Save a private copy from the original post. The sender’s message stays in Sent to me.", color = AdhxColors.InkSoft)
            } else {
                SaveAudiencePicker(draft, change = { draft = it })
            }
            PrimaryButton(if (draft.to == null) "Save" else "Send privately",
                onClick = { onSave(draft) }, enabled = draft.ready, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** Only shared originals can be copied on the server. A private send can
 * instead queue the original link as a fresh, explicitly private save. */
object KeepToo {
    const val KEPT = "In your saves too"
    private const val COULDNT = "Couldn’t save it"

    suspend fun keep(context: Context, post: PhonePost, choice: AudienceDraft): Pair<Boolean, String> {
        val store = ConnectionStore.get(context)
        val connection = store.current() ?: return false to COULDNT
        if (!choice.ready) return false to COULDNT
        if (post.directOnly) {
            val link = post.sourceUrl?.takeIf { it.isNotBlank() && choice.audience == SaveAudience.MINE }
                ?: return false to COULDNT
            val history = HistoryStore.get(context)
            return try {
                val id = history.addShare(link, post.platform, privateDefault = true, connection = connection)
                history.update(id) { it.confirm(true, null, null) }
                SaveQueue.enqueue(context, link, id)
                false to "Queued a private save"
            } catch (_: HistoryWriteException) { false to COULDNT }
        }
        val result = AdhxApi(connection).keepPost(post, choice.isPrivate, choice.to, choice.words)
        if (!connection.sameCredential(store.current())) return false to COULDNT
        return when (result) {
            is ApiResult.Ok -> {
                if (!result.value.saved) return false to COULDNT
                Privacy.saved(post, choice.isPrivate)
                true to when {
                    choice.to != null && !result.value.sent -> "Saved privately. Check if you’ve already sent this."
                    choice.to != null -> "Sent privately to @" + choice.to
                    choice.isPrivate -> "Saved just for you"
                    else -> "Saved for everyone"
                }
            }
            is ApiResult.Failed -> false to (result.message ?: COULDNT)
            ApiResult.Offline -> false to LibraryViewModel.OFFLINE
        }
    }
}
