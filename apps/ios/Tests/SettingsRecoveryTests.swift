import Foundation
import Combine

// swiftc apps/ios/Shared/API.swift apps/ios/Shared/FriendsAPI.swift apps/ios/App/Settings/SettingsAPI.swift apps/ios/App/Doing/DoingScope.swift apps/ios/App/Doing/DoingModel.swift apps/ios/App/Settings/SettingsModel.swift apps/ios/Tests/SettingsRecoveryTests.swift -o /tmp/adhx-settings-recovery && /tmp/adhx-settings-recovery
@MainActor enum KnownPeople {
    static var latest: [Saver] = []
    static func replace(with members: [Saver]) { latest = members }
}

@MainActor final class FixtureClient {
    var error: APIError? = .offline
    var summaries: [Bool] = []
    var suspendPeople = false
    var pending: CheckedContinuation<PeopleAnswer, Error>?
    func people() async throws -> PeopleAnswer {
        if suspendPeople { return try await withCheckedThrowingContinuation { pending = $0 } }
        if let error { throw error }
        return try JSONDecoder().decode(PeopleAnswer.self, from: Data(#"{"members":[{"username":"sam","isYou":true}]}"#.utf8))
    }
    func doing(summaryOnly: Bool) async throws -> DoingAnswer {
        summaries.append(summaryOnly)
        if let error { throw error }
        return try JSONDecoder().decode(DoingAnswer.self, from: Data(#"{"summary":{"onTheirWay":0}}"#.utf8))
    }
    func answer(request: String, _ decision: JoinDecision, picks: [WelcomeVideo]) async throws {}
    func retry(_ post: PostRef) async throws {}
}

@MainActor enum Store {
    static var id = "first"
    static let test = FixtureClient()
    struct Connection {
        let id: String
        let client: FixtureClient
        @MainActor var isCurrent: Bool { Store.id == id }
    }
    static func captureConnection() -> Connection? { Connection(id: id, client: test) }
    static func client() -> FixtureClient? { test }
}

@main struct SettingsRecoveryTests {
    @MainActor static func main() async {
        let settings = SettingsModel(), doing = DoingModel(), client = Store.test
        var revoked = false
        settings.onBadKey = { revoked = true }
        await settings.refreshPanel(doing: doing)
        precondition(settings.loadError != nil && doing.loadError != nil)
        precondition(doing.settingsLine != "No jobs on the server", "A failed request is not an empty queue")
        client.error = nil
        await settings.refreshPanel(doing: doing)
        precondition(settings.loadError == nil && settings.me?.username == "sam")
        precondition(doing.loadError == nil && doing.settingsLine == "No jobs on the server")
        precondition(client.summaries == [true, true] && !doing.hasDetails, "Settings only needs counts")

        // An old request finishing last must not put the warning back.
        client.suspendPeople = true
        let old = Task { await settings.load() }
        while client.pending == nil { await Task.yield() }
        client.suspendPeople = false
        await settings.refreshPanel(doing: nil)
        client.pending?.resume(throwing: APIError.offline)
        await old.value
        precondition(settings.loadError == nil && KnownPeople.latest.first?.username == "sam")

        // A response for a removed phone must not disconnect its replacement.
        client.pending = nil
        client.suspendPeople = true
        let obsolete = Task { await settings.load() }
        while client.pending == nil { await Task.yield() }
        Store.id = "new phone"
        client.pending?.resume(throwing: APIError.badKey("removed"))
        await obsolete.value
        precondition(!revoked)
        client.suspendPeople = false
        client.error = .badKey("removed")
        await settings.load()
        precondition(revoked)
        print("Settings recovery, summary, stale error and replacement pairing passed")
    }
}
