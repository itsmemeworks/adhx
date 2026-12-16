package com.adhx.share.links

import com.adhx.share.net.AdhxApi
import com.adhx.share.net.ApiResult
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.TimeUnit

class BrowserConnectionTest {
    private val origin = "https://friends.example:443"
    private val app = "com.adhx.share://connect?server=https%3A%2F%2Ffriends.example%3A443"

    @Test fun requiresOnlyAnExactHttpsOrigin() {
        assertEquals(origin, BrowserConnection.invitation(app, null))
        assertEquals(origin, BrowserConnection.invitation(app, origin))
        assertNull(BrowserConnection.invitation(app, "https://elsewhere.example"))
        for (extra in listOf("#secret", "&server=https://elsewhere.example", "&invite=x", "%2Fpath", "%3F", "%23", "%ZZ")) {
            assertNull(BrowserConnection.invitation(app + extra, null))
        }
        for (url in listOf("https://", "http://friends.example", "https://a@b.example", "https://a.example:0",
            "https://a.example:65536", "https://a.example/path", "https://a..example", "https://a.example.", "https://a.example?key=x")) {
            assertNull(BrowserConnection.begin(url))
        }
    }

    @Test fun onlyTheMatchingBrowserAttemptCanComplete() {
        val attempt = BrowserConnection.begin(origin)!!
        val url = attempt.start.toHttpUrl()
        val state = url.queryParameter("state")!!
        assertEquals("/api/app/connect", url.encodedPath)
        assertEquals("android", url.queryParameter("client"))
        assertEquals(3, url.querySize)
        assertEquals(43, state.length)
        val code = "c".repeat(43)
        val result = "com.adhx.share://connected?code=$code&state=$state"
        val exchange = attempt.accept(result)!!
        assertNotEquals(state, exchange.verifier)
        assertFalse(attempt.start.contains(exchange.verifier))
        val digest = MessageDigest.getInstance("SHA-256").digest(exchange.verifier.toByteArray())
        assertEquals(Base64.getUrlEncoder().withoutPadding().encodeToString(digest), url.queryParameter("challenge"))
        assertEquals(code, exchange.code)
        assertNull(attempt.accept(result, System.nanoTime() + 421_000_000_000L))
        assertNull(BrowserConnection.begin(origin)!!.accept(result))
        for (bad in listOf(result + "#other", result + "&state=$state", result.replace("connected", "connected.other"),
            result.replace(code, "short"), result + "&server=https://elsewhere.example")) {
            assertNull(attempt.accept(bad))
        }
    }

    @Test fun exchangeNeverFollowsARedirectOrSendsCookies() {
        MockWebServer().use { server ->
            MockWebServer().use { other ->
                server.enqueue(MockResponse().setResponseCode(307).addHeader("Location", other.url("/next")))
                other.enqueue(MockResponse().setBody("{}"))
                val api = AdhxApi(server.url("/").toString(), null)
                val result = runBlocking { api.exchange("code", "state", "verifier") }
                assertTrue(result is ApiResult.Failed)
                val sent = server.takeRequest(2, TimeUnit.SECONDS)!!
                assertEquals("/api/app/connect/exchange", sent.path)
                assertNull(sent.getHeader("Authorization"))
                assertNull(sent.getHeader("Cookie"))
                assertTrue(sent.body.readUtf8().contains("\"client\":\"android\""))
                assertEquals(0, other.requestCount)
            }
        }
    }
}
