import Foundation

/// Keep native media requests out of the system's shared cookie jar.
/// This also prevents a stale account or a sibling app supplying authority.
enum MediaAccess {
    static func sameOrigin(_ a: URL, _ b: URL) -> Bool {
        func port(_ url: URL) -> Int? { url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80) }
        return a.user == nil && a.password == nil && b.user == nil && b.password == nil &&
            a.host != nil && a.host?.lowercased() == b.host?.lowercased() &&
            ["https", "http"].contains(a.scheme?.lowercased()) &&
            a.scheme?.lowercased() == b.scheme?.lowercased() && port(a) == port(b)
    }

    private static func localMedia(_ url: URL, _ server: URL) -> Bool {
        guard sameOrigin(url, server) else { return false }
        let base = server.path == "/" ? "" : server.path
        let path = url.standardized.path
        return path.hasPrefix(base + "/api/files/") || path.hasPrefix(base + "/api/media/")
    }

    static func request(_ url: URL, server: URL?, key: String?) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpShouldHandleCookies = false
        if let server, let key, localMedia(url, server) {
            request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    /// AVPlayer has no public bearer header option. Pass only the separately
    /// sealed, read-only playback proof to this one HTTPS asset, never the key.
    static func playbackCookie(for url: URL, server: URL, key: String) -> HTTPCookie? {
        guard url.scheme == "https", localMedia(url, server), key.hasPrefix("g1_"),
              let host = server.host, let dot = key.firstIndex(of: ".") else { return nil }
        let proof = String(key[key.index(after: dot)...])
        guard proof.range(of: "^[A-Za-z0-9_-]{80,128}$", options: .regularExpression) != nil else { return nil }
        return HTTPCookie(properties: [
            .originURL: URL(string: "https://" + host) ?? server, .name: "__Host-adhx-player",
            .value: proof, .secure: "TRUE", .path: "/", .discard: "TRUE"
        ])
    }

    static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForRequest = 30
        return URLSession(configuration: config, delegate: MediaRedirect(), delegateQueue: nil)
    }()
}

private final class MediaRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let from = task.originalRequest, let origin = from.url, let to = request.url,
              MediaAccess.sameOrigin(origin, to) else { return completionHandler(nil) }
        var next = request
        next.httpShouldHandleCookies = false
        if let key = from.value(forHTTPHeaderField: "Authorization") {
            guard to.standardized.path.hasPrefix("/api/files/") || to.standardized.path.hasPrefix("/api/media/")
            else { return completionHandler(nil) }
            next.setValue(key, forHTTPHeaderField: "Authorization")
        }
        completionHandler(next)
    }
}
