import Foundation

@main
struct PlayerSelectionTests {
    @MainActor
    static func main() throws {
        var stops = 0
        let first = PlaybackSession(connection: "old") { stops += 1 }
        let second = PlaybackSession(connection: "old") { stops += 1 }
        let next = PlaybackSession(connection: "new") { stops += 1 }
        PlaybackSession.end("old")
        PlaybackSession.end("old")
        precondition(stops == 2 && !first.active && !second.active && next.active)

        let posts = try JSONDecoder().decode([PhonePost].self, from: Data("""
            [{"platform":"x","id":"one","kind":"video","author":{"handle":"a"}},
             {"platform":"x","id":"two","kind":"video","author":{"handle":"b"}}]
            """.utf8))
        let a = posts[0].key, b = posts[1].key
        let active = PlayerSelection.start(in: posts, requested: b)
        precondition(active == b && PlayerSelection.share(posts[1], current: active)?.key == b)
        precondition(PlayerSelection.share(posts[0], current: active) == nil)
        precondition(PlayerSelection.start(in: posts, requested: "removed") == a)
        precondition(PlayerSelection.start(in: posts, requested: "end", end: "end") == "end")
        precondition(PlayerSelection.start(in: [], requested: b) == nil)

        // The player observes this value, independently of queue identity.
        let text = PhonePost(platform: "x", postId: "two", kind: "text", author: posts[1].author, text: "Still processing")
        let clip = PhoneMedia(kind: "video", url: "/clip.mp4", posterUrl: nil, width: 432, height: 768, durationMs: 7000)
        var ready = PhonePost(platform: "x", postId: "two", kind: "video", author: text.author, text: text.text, media: [clip])
        precondition(text.key == ready.key && PlayerSelection.source(in: [text], current: b) == nil)
        let source = PlayerSelection.source(in: [posts[0], ready], current: b)
        precondition(source == PlayerSelection.Source(key: b, address: clip.url))
        ready.isPrivate = true
        precondition(PlayerSelection.source(in: [ready, posts[0]], current: b) == source)
        precondition(PlayerSelection.source(in: [ready], current: a) == nil)
        precondition(PlayerSelection.source(in: [ready, posts[0]], current: a) == nil)
        precondition(PlayerSelection.source(in: [ready], current: nil) == nil)
        let other = PhonePost(platform: "x", postId: "one", kind: "video", author: text.author, text: "", media: [clip])
        precondition(PlayerSelection.source(in: [other], current: a) != source)
        let photo = PhonePost(platform: "x", postId: "two", kind: "photo", author: text.author, text: "", media: [clip])
        precondition(PlayerSelection.source(in: [photo], current: b) == nil)
        let local = PhoneMedia(kind: "video", url: "/api/files/example", posterUrl: nil, width: 432, height: 768, durationMs: 7000)
        var neighbour = PhonePost(platform: "x", postId: "two", kind: "video", author: text.author, text: "", media: [local])
        precondition(PlayerSelection.upcoming(in: [other, neighbour], current: a)?.key == b)
        precondition(PlayerSelection.upcoming(in: [other, photo, neighbour], current: a) == nil)
        precondition(PlayerSelection.upcoming(in: [other, neighbour], current: b) == nil)
        neighbour.isPrivate = true
        precondition(PlayerSelection.upcoming(in: [other, neighbour], current: a) == nil)
        neighbour.isPrivate = false
        neighbour.directOnly = true
        precondition(PlayerSelection.upcoming(in: [other, neighbour], current: a) == nil)
        precondition(PlayerSelection.share(neighbour, current: b) == nil)

        // Finishing while a reaction or Share is up must not dismiss that UI.
        // A delayed finish cannot skip a different post after a manual swipe.
        let playing = PlayerPresentation(reacting: false, sharing: false)
        let reacting = PlayerPresentation(reacting: true, sharing: false)
        let sharing = PlayerPresentation(reacting: false, sharing: true)
        precondition(playing.showControls && !playing.held)
        precondition(!reacting.showControls && reacting.held)
        precondition(sharing.held)
        precondition(playing.advanceAfter(finished: nil, current: a) == nil)
        precondition(reacting.advanceAfter(finished: a, current: a) == nil)
        precondition(sharing.advanceAfter(finished: a, current: a) == nil)
        precondition(playing.advanceAfter(finished: a, current: a) == a)
        precondition(playing.advanceAfter(finished: a, current: b) == nil)
        precondition(playing.advanceAfter(finished: b, current: nil) == nil)
        precondition(playing.advanceAfter(finished: b, current: b) == b)

        var drafts = ReactionDrafts()
        drafts.edit(" a reply ", for: a, current: a)
        drafts.begin(a)
        precondition(drafts.finish(.text("a reply"), on: a, sent: false))
        precondition(drafts.retrying(a) && drafts.failure(a) != nil)
        precondition(drafts[b].isEmpty && drafts.failure(b) == nil && !drafts.retrying(b))
        drafts.edit("stale", for: a, current: b)
        drafts.edit("other", for: b, current: b)
        precondition(drafts.text(a) == "a reply" && drafts.text(b) == "other")
        drafts.begin(a)
        drafts.edit("new", for: a, current: a)
        precondition(!drafts.finish(.text("a reply"), on: a, sent: true))
        precondition(drafts.text(a) == "new")
        precondition(drafts.finish(.text("new"), on: a, sent: true))
        precondition(drafts[a].isEmpty && drafts[b] == "other")
        drafts.begin(b)
        precondition(drafts.finish(.emoji("🔥"), on: b, sent: false))
        precondition(drafts.failure(a) == nil && !drafts.retrying(b) && drafts.failure(b) != nil)
        drafts.edit("updated", for: b, current: b)
        precondition(drafts.failure(b) == nil)
        precondition(ReactionAudience.post.contains("see this post") && ReactionAudience.live.contains("watching"))
        print("Player selection, neighbouring actions, draft isolation and late responses passed")
    }
}
