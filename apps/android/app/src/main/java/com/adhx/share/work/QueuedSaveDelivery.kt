package com.adhx.share.work

import com.adhx.share.data.HistoryItem
import com.adhx.share.net.AdhxApi
import com.adhx.share.net.ApiResult
import com.adhx.share.net.SaveResponse
import kotlinx.coroutines.delay

/** Durable two-phase delivery. All mutable intent is reread from storage, never a share-sheet closure. */
class QueuedSaveDelivery(
    private val api: AdhxApi,
    private val read: () -> HistoryItem?,
    private val update: ((HistoryItem) -> HistoryItem) -> Unit,
    private val waitForChoice: suspend (Long) -> Unit = { delay(it) },
) {
    /** Confirm the durable choice while metadata is still loading. Waiting
     * locally for Done avoids hitting the server on a fast timer. Dismissal
     * needs the repeat flag first, as does an untouched device default. */
    private suspend fun beforePoll(ms: Long): ApiResult<Unit> {
        val initial = read() ?: return ApiResult.Failed(410, "removed", null)
        if (initial.audienceConfirmed == false) waitForChoice(ms)
        val intent = read() ?: return ApiResult.Failed(410, "removed", null)
        val receipt = intent.queueId
        val choice = intent.privateChoice
        if (intent.publishPending && intent.audienceConfirmed == true &&
            receipt != null && choice != null && !intent.dismissed) {
            val ack = api.queuedPrivacy(receipt, choice, intent.privacyIntentVersion, intent.recipient, intent.privateMessage)
            if (ack !is ApiResult.Ok) return ack
            update { current ->
                if (current.queueId != receipt || current.privacyIntentVersion != intent.privacyIntentVersion) current
                else current.copy(publishPending = false, isPrivate = choice, recipient = null, privateMessage = null)
            }
        } else if (initial.audienceConfirmed != false) delay(ms)
        return ApiResult.Ok(Unit, 200)
    }

    suspend fun run(interval: () -> Long, limitMs: Long): ApiResult<SaveResponse> {
        val item = read() ?: return ApiResult.Failed(410, "removed", null)
        // A finished receipt retry must never POST a duplicate save.
        val received = item.asPost()
        // A note written before the save went out rides along with it.
        val sentNote = item.note.takeIf { item.audienceConfirmed == null && item.recipient == null &&
            item.notePending && received == null && item.queueId == null }
        val noteSent: (HistoryItem) -> HistoryItem = { if (sentNote != null && it.note == sentNote) it.copy(notePending = false) else it }
        val result = if (received != null) ApiResult.Ok(received, 200) else if (item.queueId != null) {
            api.followQueued(item.queueId, interval, limitMs, ::beforePoll)
        } else {
            api.saveAndFollow(item.link, interval, limitMs,
                justForMe = item.audienceConfirmed == null && (item.privateChoice ?: (item.privateDefault == true)),
                explicit = item.audienceConfirmed == null && item.privateChoice != null,
                deferPublish = true,
                requestId = item.id,
                note = sentNote,
                waitForPoll = ::beforePoll,
                onQueued = { receipt -> update { noteSent(it.queuedWith(receipt)) } })
        }
        if (result !is ApiResult.Ok) return result
        if (sentNote != null) update(noteSent)
        val post = result.value
        if (read()?.postId == null) update { it.savedWith(post) }
        while (true) {
            val current = read() ?: return ApiResult.Failed(410, "removed", null)
            if (!current.publishPending) break
            // The server stages new rows privately. Never publish to a
            // default while the sender is still choosing a recipient.
            if (current.audienceConfirmed == false) return ApiResult.Ok(post, 200)
            val choice = current.publicationChoice(post)
            val version = current.privacyIntentVersion
            val ack = if (current.queueId != null) api.queuedPrivacy(current.queueId, choice, version,
                    current.recipient, current.privateMessage)
                else if (current.recipient != null) ApiResult.Failed(409, "not_delivered", "This ADHX can’t send privately.")
                // Older synchronous servers have no two-phase receipt. A changed choice still persists/retries.
                else if (choice != null) api.setPrivate(post.platform, post.id, choice)
                else ApiResult.Ok(Unit, 200)
            when (ack) {
                is ApiResult.Failed -> return ack
                ApiResult.Offline -> return ApiResult.Offline
                is ApiResult.Ok -> Unit
            }
            update { it.acknowledged(choice, post, version) }
        }
        // Refresh the staged private flag after publication; failed refresh is harmless, choice is committed.
        val receipt = read()?.queueId
        val fresh = receipt?.let { api.queued(it) }
        if (receipt != null) when (fresh) {
            is ApiResult.Failed -> return fresh
            ApiResult.Offline -> return ApiResult.Offline
            is ApiResult.Ok -> if (fresh.value.state == "failed") {
                return ApiResult.Failed(409, fresh.value.code, fresh.value.error)
            }
            null -> Unit
        }
        val published = if (fresh is ApiResult.Ok) fresh.value.post ?: post else
            post.copy(isPrivate = read()?.isPrivate ?: post.isPrivate)
        update { it.savedWith(published) }
        return ApiResult.Ok(published, 200)
    }
}
