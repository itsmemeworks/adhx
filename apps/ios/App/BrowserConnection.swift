import CryptoKit
import Foundation

/// No session cookie, invite, access key or password travels in a link.
/// The app chooses the server BEFORE opening the browser. The callback
/// cannot choose a different server or start a connection on its own.
struct BrowserConnection {
    static let scheme = "com.adhx.share"
    static let configured: URL? = {
        guard let host = Bundle.main.object(forInfoDictionaryKey: "ADHXJoinHost") as? String else { return nil }
        return origin("https://" + host)
    }()

    static func origin(_ text: String) -> URL? {
        guard text.count <= 275, let c = URLComponents(string: text),
              c.scheme == "https", let host = c.host, !host.isEmpty, host.count <= 253,
              host.split(separator: ".", omittingEmptySubsequences: false).allSatisfy({ part in
                  part.range(of: "^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$", options: .regularExpression) != nil
              }),
              let address = c.url, "https://" + host + (c.port.map { ":\($0)" } ?? "") == text,
              c.port.map({ (1...65535).contains($0) }) ?? true else { return nil }
        return address
    }

    static func invitation(_ url: URL, pinned: URL? = configured) -> URL? {
        guard url.absoluteString.count <= 512, url.absoluteString.hasPrefix(scheme + "://connect?server="),
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.fragment == nil, let items = parts.queryItems, items.count == 1,
              let value = items.first?.value, let server = origin(value),
              pinned == nil || server == pinned else { return nil }
        return server
    }

    let server: URL
    let state: String
    let verifier: String
    private let started = ContinuousClock.now

    init(server: URL) {
        self.server = server
        state = Self.token()
        verifier = Self.token()
    }

    private static func token() -> String {
        SymmetricKey(size: .bits256).withUnsafeBytes { encode(Data($0)) }
    }

    private static func encode(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    var challenge: String { Self.encode(Data(SHA256.hash(data: Data(verifier.utf8)))) }

    var start: URL {
        server.appending(path: "api/app/connect").appending(queryItems: [
            URLQueryItem(name: "client", value: "ios"),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "challenge", value: challenge)
        ])
    }

    func code(from callback: URL, now: ContinuousClock.Instant = .now) -> String? {
        guard started.duration(to: now) < .seconds(420), callback.absoluteString.count < 160,
              let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false),
              let code = parts.queryItems?.first?.value,
              code.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil,
              callback.absoluteString == Self.scheme + "://connected?code=\(code)&state=\(state)"
        else { return nil }
        return code
    }
}
