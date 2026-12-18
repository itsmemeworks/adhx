package com.adhx.share.links

import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** One in-memory authorisation. The browser never sees the verifier or phone key. */
class BrowserConnection private constructor(val server: String) {
    private val state = token()
    private val started = System.nanoTime()
    private val verifier = token()
    private val challenge = encode(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
    val start = "$server/api/app/connect?client=android&state=$state&challenge=$challenge"

    /** Reject extra, missing and repeated parameters, hosts, paths or scheme changes. */
    fun accept(callback: String, now: Long = System.nanoTime()): Exchange? {
        if (callback.length > 160 || now - started !in 0 until 420_000_000_000L) return null
        val match = CALLBACK.matchEntire(callback) ?: return null
        if (match.groupValues[2] != state) return null
        return Exchange(match.groupValues[1], state, verifier)
    }

    class Exchange(val code: String, val state: String, val verifier: String)

    companion object {
        const val SCHEME = "com.adhx.share"
        private const val PREFIX = "$SCHEME://connect?server="
        private val CALLBACK = Regex("""com[.]adhx[.]share://connected\?code=([A-Za-z0-9_-]{43})&state=([A-Za-z0-9_-]{43})""")
        private val random = SecureRandom()

        private fun encode(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        private fun token() = encode(ByteArray(32).also(random::nextBytes))

        private fun origin(text: String): String? {
            if (text.length !in 9..275) return null
            val uri = runCatching { URI(text) }.getOrNull() ?: return null
            val host = uri.host ?: return null
            if (host.length > 253 || host.endsWith('.') || host.contains(':')) return null
            if (uri.port != -1 && uri.port !in 1..65535) return null
            val port = if (uri.port == -1) "" else ":" + uri.port
            return text.takeIf { it == "https://$host$port" }
        }

        fun configured(host: String): String? = origin("https://$host")

        fun invitation(link: String, pinned: String?): String? {
            if (link.length > 512 || !link.startsWith(PREFIX)) return null
            val value = runCatching { URLDecoder.decode(link.removePrefix(PREFIX), "UTF-8") }.getOrNull() ?: return null
            return origin(value)?.takeIf { pinned == null || pinned == it }
        }

        fun begin(server: String): BrowserConnection? = origin(server)?.let(::BrowserConnection)
    }
}
