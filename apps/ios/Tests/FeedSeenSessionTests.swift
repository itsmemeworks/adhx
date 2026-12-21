import Combine
import Foundation

struct Saver {
  let username: String
  var isYou = false
}
struct PostRef: Hashable { let key: String }
struct PhonePost {
  let key: String
  var ref: PostRef { PostRef(key: key) }
  var viewRef: PostRef { ref }
  var kind = "video"
  var sentToYou = false
  var section: LineupSection? = .just
  var savers: [Saver] = []
}
enum FeedMode { case new, everyone, friends, mine, sent, weekly }
enum FeedType: String, CaseIterable {
  case video, photo, text, article
  static let standard: Set<FeedType> = [.video, .photo]
  init(kind: String) { self = FeedType(rawValue: kind) ?? .text }
}
enum LineupSection: CaseIterable {
  case just, unseen, foryou
  var isUnseen: Bool { self != .foryou }
}
struct FeedPage {
  var items: [PhonePost]
  var inbox: Set<String>? = []
  var inboxVersion: Int? = 0
  var nextCursor: String? = nil
  var caughtUp = true
  var hidden: [FeedType: Int] = [:]
  var nothingYet = false
  var sections: [LineupSection: Int]? = [.just: 3]
}
enum APIError: Error {
  case badKey, offline
  var code: String { "test" }
  var message: String { "test" }
  var isMissing: Bool { false }
}
class FixtureDefaults {
  func stringArray(forKey: String) -> [String]? { nil }
  func set(_ value: Any?, forKey: String) {}
}
enum AppGroup { static let defaults = FixtureDefaults() }
enum PlayerView { static let endKey = "__end" }
enum KnownPeople { static func remember(_ people: [Saver]) {} }
@MainActor final class FixtureClient {
  var page = FeedPage(items: [PhonePost(key: "a"), PhonePost(key: "b"), PhonePost(key: "c")])
  var seenCalls: [[PostRef]] = []
  var arrivals: Set<String> = []
  var pausedPage: CheckedContinuation<FeedPage, Never>?
  var pausedInbox: CheckedContinuation<Set<String>, Never>?
  var suspendRequests = false
  var version = 0
  func inboxDeliveries() async throws -> (deliveries: Set<String>, version: Int?) {
    if suspendRequests {
      let values = await withCheckedContinuation { pausedInbox = $0 }
      return (values, version)
    }
    return (arrivals, version)
  }
  var requestedSearch = ""
  func feed(mode: FeedMode, cursor: String?, types: Set<FeedType>, lineup: Bool = false, sentQuery: String = "")
    async throws -> FeedPage
  {
    requestedSearch = sentQuery
    if suspendRequests { return await withCheckedContinuation { pausedPage = $0 } }
    return page
  }
  func feedWeights() async throws -> [String: Int] { [:] }
  func setFeedWeight(_ user: String, _ weight: Int) async throws -> [String: Int] { [:] }
  func feedTypes() async throws -> Set<FeedType> { FeedType.standard }
  func setFeedTypes(_ types: Set<FeedType>) async throws {}
  func seen(_ posts: [PostRef]) async throws {
    try Task.checkCancellation()
    seenCalls.append(posts)
  }
}
@MainActor enum Store {
  static let transport = FixtureClient()
  static var connectionId = "test"
  static func client() -> FixtureClient? { transport }
}
@main struct FeedSeenSessionTests {
  /// Flushes until the 2 s dwell has produced `calls` batches. A fixed 2.1 s
  /// sleep raced the dwell timer on busy CI runners; this allows up to 8 s.
  @MainActor static func waitForSeen(_ feed: FeedModel, _ client: FixtureClient, calls: Int) async {
    for _ in 0..<80 {
      try? await Task.sleep(nanoseconds: 100_000_000)
      await feed.flushSeen()
      if client.seenCalls.count >= calls { return }
    }
  }

  // Reconnecting with an empty queue starts both requests. If Home gets the
  // post first, the old inbox baseline must not advertise it a second time.
  @MainActor static func reconnect(_ client: FixtureClient) async {
    let feed = FeedModel()
    client.page = FeedPage(items: [])
    await feed.reload()
    client.suspendRequests = true
    let load = Task { await feed.reload() }
    while client.pausedPage == nil { await Task.yield() }
    let check = Task { await feed.checkInbox() }
    while client.pausedInbox == nil { await Task.yield() }
    let page = FeedPage(items: [PhonePost(key: "already here", sentToYou: true)], inbox: ["received"])
    client.pausedPage?.resume(returning: page)
    await load.value
    client.pausedInbox?.resume(returning: ["received"])
    await check.value
    client.suspendRequests = false
    precondition(feed.currentKey == "already here" && !feed.hasDelivery, "no duplicate Watch prompt")
    client.arrivals = ["received", "later"]
    await feed.checkInbox()
    precondition(feed.hasDelivery && feed.currentKey == "already here", "a different send still gets a prompt")
    feed.pause()
  }

  // An explicit flush would conceal cancellation by the delayed task itself.
  @MainActor static func scheduledSeen(_ client: FixtureClient) async {
    let feed = FeedModel()
    client.page = FeedPage(items: [PhonePost(key: "scheduled"), PhonePost(key: "next")])
    await feed.reload()
    feed.shown(0)
    feed.shown(1)
    for _ in 0..<125 {
      if client.seenCalls.contains(where: { $0.contains(PostRef(key: "scheduled")) }) { break }
      try? await Task.sleep(nanoseconds: 100_000_000)
    }
    let keys = client.seenCalls.flatMap { $0 }.map(\.key)
    precondition(keys.filter { $0 == "scheduled" }.count == 1 && keys.contains("next"),
                 "the automatic seen batch must reach the server without another tap")
    feed.pause()
  }

  @MainActor static func main() async {
    let feed = FeedModel()
    let client = Store.transport
    await feed.reload()
    feed.shown(0)
    await waitForSeen(feed, client, calls: 1)
    precondition(client.seenCalls.flatMap { $0 }.map(\.key) == ["a"])
    precondition(feed.watched.contains("a"))
    // A later first-time send by a friend makes this already-watched post New again.
    // This is the server's documented unseen-send override of post_views.
    feed.pause()
    client.page.items[0].sentToYou = true
    await feed.reload()
    feed.shown(0)
    await waitForSeen(feed, client, calls: 2)
    precondition(client.seenCalls.count == 2, "a fresh send gets a new acknowledgement")
    precondition(feed.watched.contains("a"))
    precondition(feed.unseenLeft == 2)
    let session = feed.presentation
    client.arrivals = ["delivery"]
    client.page = FeedPage(items: [PhonePost(key: "new", sentToYou: true)], inbox: client.arrivals)
    await feed.checkInbox()
    precondition(feed.hasDelivery && feed.currentKey == "a" && feed.presentation == session)
    await feed.openDelivery()
    precondition(feed.mode == .sent, "watch opens delivery history, not the first welcome pick")
    precondition(!feed.hasDelivery && feed.currentKey == "new" && feed.presentation != session)
    // A read disappearing from the inbox should not make another banner.
    client.arrivals = []
    await feed.checkInbox()
    precondition(!feed.hasDelivery)
    feed.shown(1)
    let nextMode = await feed.replay()
    precondition(nextMode == nil && feed.mode == .everyone)
    for _ in 0..<3 {
      feed.shown(1)
      let target = await feed.replay()
      precondition(target == "new", "a second or later replay rewinds the same queue")
      feed.shown(0)
    }
    feed.shown(1)
    client.arrivals = ["another"]
    client.page = FeedPage(items: [PhonePost(key: "arrived", sentToYou: true)], inbox: client.arrivals)
    await feed.checkInbox()
    precondition(feed.mode == .sent && feed.currentKey == "arrived" && !feed.hasDelivery)
    await feed.setMode(.sent)
    await feed.searchSent("  match  ")
    precondition(client.requestedSearch == "match" && feed.sections == nil && feed.currentKey == "arrived")
    client.version = 1
    client.arrivals = []
    client.page = FeedPage(items: [], inboxVersion: 1)
    await feed.checkInbox()
    precondition(feed.items.isEmpty && feed.sentQuery == "match", "withdrawal clears a seen delivery and keeps the filter")
    client.page = FeedPage(items: [PhonePost(key: "story", kind: "text")], inboxVersion: 1)
    await feed.setMode(.weekly)
    precondition(feed.currentKey == "story", "weekly includes text even with the default Home filter")
    precondition(client.requestedSearch == "" && feed.sentQuery.isEmpty && feed.atEnd)
    client.page = FeedPage(items: [PhonePost(key: "older-server")], inbox: nil)
    await feed.checkAgain()
    precondition(feed.currentKey == "older-server" && feed.inbox == nil)
    feed.pause()
    client.version = 0
    await reconnect(client)
    await scheduledSeen(client)
    print(
      "FeedSeenSessionTests passed: seen calls=\(client.seenCalls.count), watched=\(feed.watched), badge=\(feed.unseenLeft)"
    )
  }
}
