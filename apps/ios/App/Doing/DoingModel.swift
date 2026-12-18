import Foundation
import Combine

/// "What your ADHX is doing" (`/api/app/doing`): posts on their way, stuck or
/// just finished. Home needs counts only. Fetch rows when the sheet or list
/// opens, and back off while idle or unreachable.
@MainActor
final class DoingModel: ObservableObject {
    @Published private(set) var items: [DoingItem] = []
    @Published private(set) var summary = DoingSummary()
    @Published private(set) var loadedOnce = false
    @Published private(set) var loadError: String?
    /// This ADHX has no `/api/app/doing` yet (404).
    @Published private(set) var unsupported = false
    /// Posts a Retry is on its way for.
    @Published private(set) var retrying: Set<String> = []
    /// What went wrong with a Retry, by post.
    @Published private(set) var retryErrors: [String: String] = [:]

    var onBadKey: () -> Void = {}

    @Published private(set) var hasDetails = false
    private var generation = UUID()
    private var scope: DoingScope { DoingScope(watchers) }
    private var watchers = Set<String>()
    private var loop: Task<Void, Never>?

    /// Still on their way (working, waiting or needing you).
    var active: [DoingItem] { items.filter { !$0.isReady } }
    var needsYou: Int { summary.needsYou }
    var onTheirWay: Int { summary.onTheirWay }
    /// On their way and not stuck.
    var moving: Int { max(0, summary.onTheirWay - summary.needsYou) }

    /// "3 on their way · 1 needs you", or nil when there's nothing.
    var line: String? {
        var parts: [String] = []
        if moving > 0 { parts.append("\(moving) on \(moving == 1 ? "its" : "their") way") }
        if needsYou > 0 { parts.append("\(needsYou) \(needsYou == 1 ? "needs" : "need") you") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// A failed count does not tell us the queue is empty.
    var settingsLine: String? {
        if loadError != nil { return "Can’t check jobs right now" }
        return line ?? (loadedOnce ? "No jobs on the server" : nil)
    }

    // MARK: Watching

    func watch(_ who: String) {
        let old = scope
        watchers.insert(who)
        if scope != old { restart() }
    }

    func unwatch(_ who: String) {
        let old = scope
        watchers.remove(who)
        if scope != old { restart() }
    }

    private func restart() {
        generation = UUID()
        loop?.cancel()
        loop = nil
        hasDetails = false
        items = []
        guard scope != .none, !unsupported else { return }
        loop = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.refresh()
                guard !self.unsupported, !Task.isCancelled else { return }
                let interval = self.scope.interval(moving: self.moving, failed: self.loadError != nil)
                try? await Task.sleep(nanoseconds: interval)
            }
        }
    }

    func refresh() async {
        guard let captured = Store.captureConnection() else { return }
        // A one-off Settings refresh has no watcher and only needs counts.
        generation = UUID()
        let current = generation
        let summaryOnly = scope != .details
        func valid() -> Bool { !Task.isCancelled && current == generation && captured.isCurrent }
        do {
            let answer = try await captured.client.doing(summaryOnly: summaryOnly)
            guard valid() else { return }
            if !summaryOnly {
                items = answer.items
                hasDetails = true
            }
            summary = answer.summary
            loadError = nil
            unsupported = false
        } catch APIError.badKey {
            if valid() { onBadKey() }
        } catch let error as APIError where error.isMissing {
            if valid() { unsupported = true }
        } catch is CancellationError {
            return
        } catch let error as APIError {
            if valid() { loadError = error.message }
        } catch {
            if valid() { loadError = APIError.offline.message }
        }
        if valid() { loadedOnce = true }
    }

    // MARK: Retry

    func retry(_ item: DoingItem) async {
        guard let client = Store.client(), !retrying.contains(item.id) else { return }
        retrying.insert(item.id)
        retryErrors[item.id] = nil
        defer { retrying.remove(item.id) }
        do {
            try await client.retry(item.ref)
            await refresh()
        } catch APIError.badKey {
            onBadKey()
        } catch let error as APIError {
            retryErrors[item.id] = error.message
        } catch {
            retryErrors[item.id] = "Couldn’t retry that. Try again."
        }
    }
}
