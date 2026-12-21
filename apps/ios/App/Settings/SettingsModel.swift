import Foundation
import Combine

/// Settings: you, your people and (admins) who's waiting to be let in
/// (`/api/app/people`).
@MainActor
final class SettingsModel: ObservableObject {
    @Published private(set) var people: PeopleAnswer?
    @Published private(set) var loadError: String?
    /// This ADHX has no `/api/app/people` yet (404).
    @Published private(set) var unsupported = false
    /// The request an answer is on its way for.
    @Published private(set) var answering: String?
    @Published private(set) var answerError: String?

    var onBadKey: () -> Void = {}

    var me: Person? { people?.members.first(where: \.isYou) }
    /// Everyone let in and not banned, you first.
    var members: [Person] { people?.members.filter { !$0.banned } ?? [] }
    var requests: [JoinRequest] { people?.isAdmin == true ? people?.requests ?? [] : [] }
    /// The first admin: whose ADHX this is.
    var owner: Person? { people?.members.first { $0.role == "owner" } }

    /// Opening Settings, pulling to refresh and retrying a waiting link
    /// must all replace stale errors and counts together.
    func refreshPanel(doing: DoingModel?) async {
        async let people: Void = load()
        await doing?.refresh()
        await people
    }

    private var lastRequest = UUID()

    func load() async {
        guard let connection = Store.captureConnection() else { return }
        let request = UUID()
        lastRequest = request
        func valid() -> Bool { !Task.isCancelled && lastRequest == request && connection.isCurrent }
        do {
            let result = try await connection.client.people()
            guard valid() else { return }
            people = result
            loadError = nil
            unsupported = false
            KnownPeople.replace(with: members.map(\.asSaver))
        } catch APIError.badKey {
            if valid() { onBadKey() }
        } catch let error as APIError where error.isMissing {
            guard valid() else { return }
            loadError = nil
            unsupported = true
        } catch is CancellationError {
        } catch {
            if valid() { loadError = "Couldn’t load your people. Pull down to try again." }
        }
    }

    /// Let someone in, not now, or keep them out.
    func answer(_ request: JoinRequest, _ decision: JoinDecision, picks: [WelcomeVideo] = []) async {
        guard let client = Store.client(), answering == nil else { return }
        answering = request.id
        answerError = nil
        defer { answering = nil }
        do {
            try await client.answer(request: request.id, decision, picks: picks)
            await load()
        } catch APIError.badKey {
            onBadKey()
        } catch let error as APIError {
            answerError = error.message
            // Someone else may have answered already: show what's true now.
            if error.isMissing { await load() }
        } catch {
            answerError = "That didn’t go through. Try again."
        }
    }
}
