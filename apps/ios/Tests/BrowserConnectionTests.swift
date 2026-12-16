import CryptoKit
import Foundation

@main
struct BrowserConnectionTests {
    static func main() {
        let server = URL(string: "https://friends.example:443")!
        func check(_ link: String, pinned: URL? = nil) -> URL? {
            BrowserConnection.invitation(URL(string: link)!, pinned: pinned)
        }
        let link = "com.adhx.share://connect?server=https%3A%2F%2Ffriends.example%3A443"
        precondition(check(link) == server && check(link, pinned: server) == server)
        precondition(check(link, pinned: URL(string: "https://elsewhere.example")) == nil)
        for extra in ["#secret", "&server=https://evil.example", "&invite=ignored", "%2Fpath", "%23", "%3Fkey%3Da"] {
            precondition(check(link + extra) == nil)
        }
        for origin in ["https://", "http://friends.example", "https://friends.example@evil.example",
                       "https://trusted.example:0", "https://a.example:65536", "https://a.example/../",
                       "https://bad..example", "https://good.example.", "https://good.example/?code=x"] {
            precondition(BrowserConnection.origin(origin) == nil)
        }
        let auth = BrowserConnection(server: server)
        let params = URLComponents(url: auth.start, resolvingAgainstBaseURL: false)!.queryItems!
        let state = params.first { $0.name == "state" }!.value!
        precondition(params.count == 3 && auth.start.path == "/api/app/connect")
        precondition(!auth.start.absoluteString.contains(auth.verifier))
        precondition(auth.verifier.count == 43 && state.count == 43 && state != auth.verifier)
        let digest = Data(SHA256.hash(data: Data(auth.verifier.utf8))).base64EncodedString()
        precondition(digest == auth.challenge.replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/") + "=")
        let code = String(repeating: "c", count: 43)
        let result = "com.adhx.share://connected?code=\(code)&state=\(state)"
        let good = URL(string: result)!
        precondition(auth.code(from: good) == code)
        precondition(auth.code(from: good, now: .now.advanced(by: .seconds(421))) == nil)
        precondition(BrowserConnection(server: server).code(from: good) == nil)
        for bad in [result + "#other", result + "&state=\(state)", result.replacingOccurrences(of: "connected", with: "connected.other"),
                    result.replacingOccurrences(of: code, with: "short"), result + "&server=https://elsewhere.example"] {
            precondition(auth.code(from: URL(string: bad)!) == nil)
        }

        let playerProof = String(repeating: "p", count: 100)
        let secret = "g1_" + String(repeating: "a", count: 100) + "." + playerProof
        let media = URL(string: "https://friends.example/api/files/twitter/123/video-1")!
        let request = MediaAccess.request(media, server: server, key: secret)
        precondition(request.value(forHTTPHeaderField: "Authorization") == "Bearer " + secret)
        precondition(!request.httpShouldHandleCookies)
        let cookie = MediaAccess.playbackCookie(for: media, server: server, key: secret)!
        precondition(cookie.domain == "friends.example" && cookie.path == "/" && cookie.isSecure)
        precondition(cookie.value == playerProof && cookie.isSessionOnly)
        precondition(MediaAccess.playbackCookie(for: media, server: server, key: "adhx_old") == nil)
        for path in ["http://friends.example/api/files/a", "https://friends.example:8080/api/files/a",
                     "https://other.example/api/files/a", "https://user@friends.example/api/files/a",
                     "https://friends.example/api/files/../../settings", "https://friends.example/api/auth/me"] {
            let url = URL(string: path)!
            precondition(MediaAccess.request(url, server: server, key: secret).value(forHTTPHeaderField: "Authorization") == nil)
            precondition(MediaAccess.playbackCookie(for: url, server: server, key: secret) == nil)
        }
        print("Browser sign-in, callback binding and isolated playback credentials passed.")
    }
}
