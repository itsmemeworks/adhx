package com.adhx.share.library

import android.content.Context
import android.net.ConnectivityManager
import android.os.PowerManager
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.source.preload.DefaultPreloadManager
import com.adhx.share.data.ConnectionStore
import com.adhx.share.net.AdhxApi
import com.adhx.share.net.PhonePost
import com.adhx.share.net.PostKind
import com.adhx.share.net.ServerAuthInterceptor

/** Never speculate past an intervening post, outside this ADHX, or on a private file. */
internal fun nextClip(server: String, current: PhonePost?, next: PhonePost?): String? {
    if (current == null || current.key == next?.key || current.kind != PostKind.VIDEO ||
        current.isPrivate || current.directOnly) return null
    return warmableClip(server, next)
}

/** Only a shared, retained video on this ADHX may be prepared early. */
internal fun warmableClip(server: String, post: PhonePost?): String? {
    if (post == null || post.kind != PostKind.VIDEO || post.isPrivate || post.directOnly) return null
    val url = post.media.firstOrNull()?.url?.let { AdhxApi.resolve(server, it) } ?: return null
    return url.takeIf { ServerAuthInterceptor.sameServer(it, server) &&
        it.encodedPath.startsWith("/api/files/") }?.toString()
}

/** One decoder. Media3 hands the next source directly to that player, without a disk cache. */
@OptIn(UnstableApi::class)
internal class ClipPlayer(context: Context) {
    private val store = ConnectionStore.get(context)
    private val owner = store.current()
    private val network = context.getSystemService(ConnectivityManager::class.java)
    private val power = context.getSystemService(PowerManager::class.java)
    private val http = OkHttpDataSource.Factory(ServerAuthInterceptor.mediaClient { store.current() })
    private val builder = DefaultPreloadManager.Builder(context) {
        DefaultPreloadManager.PreloadStatus.specifiedRangeLoaded(750L)
    }.setDataSourceFactory(DefaultDataSource.Factory(context, http))
    private val preload = builder.build()
    val player = builder.buildExoPlayer().apply {
        repeatMode = Player.REPEAT_MODE_OFF
        volume = 0f
    }
    private var prepared: MediaItem? = null
    private var playing: MediaItem? = null
    private var closed = false

    private fun allowed() = network?.isActiveNetworkMetered == false &&
        network.restrictBackgroundStatus != ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED &&
        power?.isPowerSaveMode == false && owner?.sameCredential(store.current()) == true

    fun warm(url: String?, index: Int) {
        if (closed) return
        val item = url?.takeIf { allowed() }?.let { MediaItem.fromUri(it) }
        if (item == prepared || (item != null && item == playing)) return
        prepared?.let { preload.remove(it) }
        prepared = item
        if (item != null) {
            preload.add(item, index)
            preload.invalidate()
        }
    }

    fun select(url: String?, index: Int) {
        if (closed) return
        val item = url?.let { MediaItem.fromUri(it) }
        val source = item?.takeIf { it == prepared && owner?.sameCredential(store.current()) == true }
            ?.let { preload.getMediaSource(it) }
        if (source != null) player.setMediaSource(source)
        else if (item != null) player.setMediaItem(item)
        else player.clearMediaItems()
        playing?.let { preload.remove(it) }
        if (source == null) prepared?.let { preload.remove(it) }
        playing = item?.takeIf { source != null }
        prepared = null
        preload.setCurrentPlayingIndex(index)
    }

    fun release() {
        if (closed) return
        closed = true
        preload.release()
        player.release()
    }
}
