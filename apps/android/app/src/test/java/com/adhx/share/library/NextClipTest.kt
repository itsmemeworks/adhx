package com.adhx.share.library

import com.adhx.share.net.PhoneMedia
import com.adhx.share.net.PhonePost
import com.adhx.share.net.PostKind
import org.junit.Assert.*
import org.junit.Test

class NextClipTest {
    private val server = "https://adhx.example"
    private val clip = PhonePost("twitter", "1", PostKind.VIDEO)
    private val file = "/api/files/twitter/2/video-1"
    private val next = clip.copy(id = "2", media = listOf(PhoneMedia("video", file)))

    @Test fun onlyTheImmediateKeptClipOnThisServer() {
        assertEquals(server + file, nextClip(server, clip, next))
        assertNull(nextClip(server, clip, null))
        assertNull(nextClip(server, clip, next.copy(kind = PostKind.PHOTO)))
        assertNull(nextClip(server, clip, next.copy(media = emptyList())))
        assertNull(nextClip(server, next, next))
        for (url in listOf("https://other.example$file", "https://adhx.example:8443$file", "/api/app/save"))
            assertNull(nextClip(server, clip, next.copy(media = listOf(PhoneMedia("video", url)))))
    }

    @Test fun firstSurfaceCanPrepareOnlyAnEligibleVideo() {
        assertEquals(server + file, warmableClip(server, next))
        assertNull(warmableClip(server, null))
        assertNull(warmableClip(server, next.copy(directOnly = true)))
        assertNull(warmableClip(server, next.copy(isPrivate = true)))
        assertNull(warmableClip(server, next.copy(kind = PostKind.PHOTO)))
        assertNull(warmableClip(server, next.copy(media = listOf(PhoneMedia("video", "https://other.example$file")))))
    }

    @Test fun privateItemsNeverTriggerPreparation() {
        assertNull(nextClip(server, clip, next.copy(directOnly = true)))
        assertNull(nextClip(server, clip, next.copy(isPrivate = true)))
        assertNull(nextClip(server, clip.copy(directOnly = true), next))
        assertNull(nextClip(server, clip.copy(isPrivate = true), next))
    }
}
