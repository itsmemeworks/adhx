import Foundation

/// A paused AVPlayer can continue requesting byte ranges, even behind a
/// sheet. Retire every player tied to the old pairing, including PiP.
@MainActor
final class PlaybackSession {
    private static let ended = Notification.Name("adhx.playback.sessionEnded")
    private var observer: NSObjectProtocol?
    private(set) var active = true

    init(connection: String, release: @escaping @MainActor () -> Void) {
        observer = NotificationCenter.default.addObserver(
            forName: Self.ended, object: nil, queue: .main
        ) { [weak self] notice in
            MainActor.assumeIsolated {
                guard let self, self.active, notice.object as? String == connection else { return }
                self.active = false
                release()
            }
        }
    }

    static func end(_ connection: String) {
        NotificationCenter.default.post(name: ended, object: connection)
    }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }
}

/// A single source for the first page, its count and the file behind its actions.
enum PlayerSelection {
    static func start(in posts: [PhonePost], requested: String?, end: String? = nil) -> String? {
        if let requested, requested == end || posts.contains(where: { $0.key == requested }) {
            return requested
        }
        return posts.first?.key
    }

    /// A worker can add a playable file to the current card without changing
    /// its key. A new saver, reaction or neighbouring card must not restart it.
    struct Source: Equatable {
        let key: String
        let address: String
    }

    static func source(in posts: [PhonePost], current: String?) -> Source? {
        guard let current, let post = posts.first(where: { $0.key == current }),
              post.plays, let address = post.media.first?.url, !address.isEmpty else { return nil }
        return Source(key: current, address: address)
    }

    static func share(_ post: PhonePost, current: String?) -> PhonePost? {
        !post.directOnly && post.key == current ? post : nil
    }

    /// Only the next entry, never a private or recipient-only asset.
    static func upcoming(in posts: [PhonePost], current: String?) -> Source? {
        guard let i = posts.firstIndex(where: { $0.key == current }), i + 1 < posts.count else { return nil }
        let next = posts[i + 1]
        guard !next.isPrivate, !next.directOnly, next.plays,
              let url = next.media.first?.url, url.hasPrefix("/api/files/") else { return nil }
        return Source(key: next.key, address: url)
    }
}

/// The player and Live both supply a composer. Keep controls out of its
/// hit area and wait for it to close before advancing an ended video.
struct PlayerPresentation {
    let reacting: Bool
    let sharing: Bool

    var showControls: Bool { !reacting }
    var held: Bool { reacting || sharing }

    func advanceAfter(finished: String?, current: String?) -> String? {
        guard !held, finished == current else { return nil }
        return finished
    }
}

enum ReactionAudience {
    static let post = "Anyone who can see this post can see your reaction."
    static let live = "Everyone watching can see this. It also stays on the post for anyone who can see it."
}

/// The pager preloads neighbouring views. Write through the originating
/// post key so a delayed text binding or HTTP response cannot cross pages.
struct ReactionDrafts {
    private var words: [String: String] = [:]
    private var failed: [String: LiveSay] = [:]

    subscript(_ key: String) -> String { words[key] ?? "" }

    func text(_ key: String) -> String { self[key].trimmingCharacters(in: .whitespacesAndNewlines) }

    mutating func edit(_ value: String, for key: String, current: String?) {
        guard key == current, self[key] != value else { return }
        words[key] = value.isEmpty ? nil : value
        failed[key] = nil
    }

    func retrying(_ key: String) -> Bool {
        guard case .text(let last) = failed[key] else { return false }
        return text(key) == last
    }

    func failure(_ key: String) -> String? {
        guard failed[key] != nil else { return nil }
        return retrying(key) ? "Couldn’t post that. Tap Retry." : "Couldn’t post that. Try again."
    }

    mutating func begin(_ key: String) { failed[key] = nil }

    mutating func finish(_ say: LiveSay, on key: String, sent: Bool) -> Bool {
        if case .text(let submitted) = say {
            guard text(key) == submitted else { return false }
            if sent { words[key] = nil }
        }
        failed[key] = sent ? nil : say
        return true
    }
}
