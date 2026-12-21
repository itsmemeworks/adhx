import Foundation
import UIKit

/// The share sheet's states (docs/specs/phone-app.md → The share sheet).
/// Holds no UIKit extension types, so the sheet views can live in Shared.
@MainActor
final class ShareFlow: ObservableObject {
    enum Phase: Equatable {
        case reading
        case saving
        case saved
        case alreadySaved
        case notAPost
        case offline
        case notConnected
        case problem(title: String, message: String)
    }

    @Published private(set) var phase: Phase = .reading
    @Published private(set) var link: String?
    @Published private(set) var platform: String?
    @Published private(set) var result: SaveResult?
    @Published private(set) var keep: StatusResult?
    @Published private(set) var closeRequested = false
    /// iOS may show the extension in its own card instead of over the app;
    /// then the backdrop is solid (as on the States boards) instead of dimmed.
    @Published var presentedInCard = false
    /// The card's height, so the extension can ask iOS for a sheet that fits it.
    @Published var cardHeight: CGFloat = 0

    /// "Add a note": said with the save, on the byline of everyone who sees it.
    @Published var note = ""
    static let noteLimit = 140

    /// "Just for me": no one else sees, counts or is told about this save.
    @Published private(set) var justForMe = false
    @Published private(set) var oneFriend = false
    @Published private(set) var recipient: String?
    @Published private(set) var recipients: [SendPerson]?
    private var peopleTask: Task<Void, Never>?
    var readyToConfirm: Bool { !oneFriend || recipient != nil }
    var audience: SaveAudience { oneFriend ? .friend : justForMe ? .mine : .everyone }
    @Published private(set) var privacyError: String?
    private var privacyTouched = false
    private var client: ADHXClient?

    private(set) var server: URL?
    private var recordId: String?
    /// The pairing this share was made under (`Store.connectionId`).
    private var connection: String?
    private var connectionIsCurrent: Bool { connection.map { Store.connectionId == $0 } ?? false }
    private var saveTask: Task<Void, Never>?
    private var pollTask: Task<Void, Never>?
    private var queueId: String?
    /// An accepted job may be waiting for an acknowledgement from the server.
    /// Only a link still on this phone can be changed purely offline.
    var isWaitingOnPhone: Bool { phase == .offline && queueId == nil }
    private var privacyTask: Task<Void, Never>?

    /// Sending the kept file from the card itself (WhatsApp, Messages…),
    /// without opening the app.
    enum Sending: Equatable {
        case idle
        /// Tapped before the copy was kept: it goes once it is.
        case waiting
        /// Coming down from your ADHX (0…1; nil while the size is unknown).
        case downloading(Double?)
        case failed(String)
    }
    @Published private(set) var sending: Sending = .idle
    private var sendTask: Task<Void, Never>?
    /// Shows the system share sheet for these files; called back with whether
    /// they went somewhere.
    var onSendFiles: (([URL], @escaping (Bool) -> Void) -> Void)?

    /// Called once the sheet has animated away.
    var onFinish: (() -> Void)?

    static let pollInterval: UInt64 = 1_500_000_000

    var isSaving: Bool { phase == .saving }

    /// The post's words and pictures for the sheet.
    var title: String? {
        guard let r = result else { return nil }
        return Format.title(platform: r.platform, author: r.author, authorName: r.authorName,
                            text: r.text, link: link ?? "")
    }

    var words: String? {
        guard let r = result, let text = r.text, !text.isEmpty else { return nil }
        // When the words are already the title, don't repeat them.
        if Network.titleIsWords(r.platform) { return nil }
        return text
    }

    var posterURL: URL? {
        guard let server else { return nil }
        return ADHXClient.resolve(result?.posterUrl, against: server)
    }

    var networkName: String { result?.network ?? Network.name(platform) }

    /// Who posted it, beside the network's mark ("Lydia Kauppi"), or the
    /// network's name when nobody is known.
    var byline: String { postedBy ?? networkName }

    /// "X, Lydia Kauppi": the same for VoiceOver, which can't see the mark.
    var bylineLabel: String { postedBy.map { "\(networkName), \($0)" } ?? networkName }

    private var postedBy: String? {
        guard let r = result else { return nil }
        let handle = r.author.flatMap { $0.isEmpty ? nil : ($0.hasPrefix("@") ? $0 : "@" + $0) }
        return r.authorName.flatMap { $0.isEmpty ? nil : $0 } ?? handle
    }

    /// The post's own words on the card, on one run of lines: a video's title
    /// on YouTube or Reddit, what was written on X or Instagram.
    var cardWords: String? {
        guard let r = result, let text = r.text else { return nil }
        if Network.titleIsWords(r.platform) { return Format.firstLine(text) }
        let words = text.split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        return words.isEmpty ? nil : words
    }

    // MARK: Flow

    func start(link: String?) {
        guard !closeRequested else { return }
        guard let link else {
            phase = .notAPost
            return
        }
        self.link = link
        platform = Network.guess(from: link)
        guard let captured = Store.captureConnection() else {
            phase = .notConnected
            return
        }
        let client = captured.client
        server = client.server
        self.client = client
        connection = captured.id

        var record = ShareRecord(link: link)
        record.connection = captured.id
        justForMe = Prefs.justForMeByDefault
        record.beginAudienceChoice()
        guard History.upsert(record) else {
            phase = .problem(title: "Couldn’t save on this phone", message: "Free some space and try again.")
            return
        }
        recordId = record.id
        connection = record.connection
        phase = .saving
        saveTask = Task { [weak self] in
            await self?.save(with: client, link: link, recordId: record.id)
        }
    }

    /// Waits for the save request, so the extension can stay up for it after the sheet closes.
    func waitForSave() async {
        await saveTask?.value
        await privacyTask?.value
    }

    /// Only an explicit Done commits the audience. Persist before waiting on
    /// the network so a killed extension can resume with the same version.
    private func confirmAudience() -> Bool {
        guard let client, let recordId, connectionIsCurrent, readyToConfirm else { return false }
        let choice = (privacyTouched || justForMe) ? justForMe : nil
        let text = Saver.clean(note)
        let target = oneFriend ? recipient : nil
        guard History.update(id: recordId, { $0.confirmAudience(choice, note: text, to: target) }) != nil else {
            privacyError = "Couldn’t remember that choice. Free some space and try again."
            return false
        }
        let first = saveTask
        privacyTask = Task { [weak self] in
            await first?.value
            guard let self, connectionIsCurrent,
                  let intent = History.all().first(where: { $0.id == recordId }) else { return }
            do {
                if let queueId = intent.queueId, intent.canAcknowledge {
                    try await client.queuedPrivacy(id: queueId, private: intent.wantsPrivate, intentVersion: intent.intentVersion,
                                                   to: intent.pendingRecipient, message: intent.pendingMessage)
                    guard connectionIsCurrent else { return }
                    History.update(id: recordId) {
                        $0.acknowledgePrivacy(version: intent.intentVersion, private: intent.wantsPrivate)
                    }
                } else if intent.queueId == nil, let result {
                    // Compatibility with synchronous servers.
                    if target != nil {
                        throw APIError.server(status: 409, code: "not_delivered", message: APIError.fallbackMessage(for: "not_delivered"))
                    }
                    if let choice, choice != result.isPrivate {
                        let now = try await client.setPrivate(platform: result.platform, id: result.id, private: choice)
                        guard connectionIsCurrent else { return }
                        History.update(id: recordId) { $0.isPrivate = now }
                    }
                } else { return }
                // A note on a shared repeat must never get there before a lock.
                guard target == nil, let text, connectionIsCurrent else { return }
                if let result {
                    _ = try await client.setNote(platform: result.platform, id: result.id, note: text)
                } else {
                    _ = try await client.save(url: intent.link, deferPublish: true, requestId: recordId, note: text)
                }
                guard connectionIsCurrent else { return }
                History.update(id: recordId) { if $0.pendingNote == text { $0.pendingNote = nil } }
            } catch APIError.server(let status, let code, let message) where [400, 403, 409].contains(status) {
                guard connectionIsCurrent else { return }
                History.update(id: recordId) {
                    guard $0.intentVersion == intent.intentVersion else { return }
                    $0.fail(.server(status: status, code: code, message: message))
                }
            } catch {
                // StatusRefresher retries the saved choice before any note.
            }
        }
        return true
    }

    private func save(with client: ADHXClient, link: String, recordId: String) async {
        do {
            guard connectionIsCurrent else { return }
            let answer = try await client.save(url: link, deferPublish: true, requestId: recordId)
            guard connectionIsCurrent else { return }
            switch answer {
            case .saved(let r):
                landed(r, client: client)
            case .queued(let id):
                // Your ADHX has it and saves it in its own time; ask how it's
                // going while the sheet is open.
                queueId = id
                guard History.update(id: recordId, { $0.queue(id); $0.publishPending = true }) != nil else {
                    phase = .problem(title: "Couldn’t remember that share", message: "It stays private. Free some space and try again.")
                    return
                }
                // Reading the queued post is safe while it is staged privately.
                if !closeRequested { waitForServer(client: client, queueId: id) }
            }
        } catch APIError.offline, APIError.slow {
            guard connectionIsCurrent else { return }
            // A lost receipt is reconciled with the same request id.
            if queueId == nil {
                History.update(id: recordId) { $0.stage = .queued }
                OfflineQueue.add(id: recordId, link: link, isPrivate: nil,
                                 connection: connection)
            }
            phase = .offline
        } catch APIError.badKey(let message) {
            guard let connection, Store.ifCurrent(connection, { Store.disconnect() }) else { return }
            History.update(id: recordId) { $0.fail(.badKey(message)) }
            phase = .notConnected
        } catch let error as APIError {
            guard connectionIsCurrent else { return }
            History.update(id: recordId) { $0.fail(error) }
            failed(code: error.code, message: error.message)
        } catch {
            // Cancelled: the sheet went away.
        }
    }

    /// Saved: show it, and how its copy is coming along.
    private func landed(_ r: SaveResult, client: ADHXClient) {
        guard connectionIsCurrent else { return }
        if let recordId { History.update(id: recordId) { $0.apply(r) } }
        result = r
        platform = r.platform
        // A new post reports its temporary staging lock. A repeat reports
        // the existing audience, which is preserved unless explicitly changed.
        if !privacyTouched, r.alreadySaved == true {
            justForMe = r.isPrivate ?? true
        }
        if r.alreadySaved == true {
            phase = .alreadySaved
        } else {
            phase = .saved
        }
        startPolling(client: client, platform: r.platform, id: r.id)
    }

    private func failed(code: String?, message: String) {
        switch code {
        case "not_a_post", "no_link":
            phase = .notAPost
        case "unavailable":
            phase = .problem(title: "Can’t save this post", message: message)
        default:
            phase = .problem(title: "Couldn’t save this", message: message)
        }
    }

    /// The server took the link and is reading it; check every 1.5 s until it
    /// lands or gives up. Closing the sheet stops asking, not the save.
    private func waitForServer(client: ADHXClient, queueId: String) {
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            var failures = 0
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: Self.pollInterval)
                guard !Task.isCancelled else { return }
                do {
                    let progress = try await client.queuedSave(id: queueId)
                    guard let self, self.connectionIsCurrent else { return }
                    switch progress.state {
                    case "saved":
                        if let post = progress.post { self.landed(post, client: client) }
                        return
                    case "failed":
                        if let recordId = self.recordId { History.update(id: recordId) { $0.apply(progress) } }
                        let code = progress.code ?? "failed"
                        self.failed(code: code, message: progress.error ?? APIError.fallbackMessage(for: code))
                        return
                    default:
                        failures = 0
                    }
                } catch {
                    failures += 1
                    if failures >= 5 { return }
                }
            }
        }
    }

    private func startPolling(client: ADHXClient, platform: String, id: String) {
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            var failures = 0
            while !Task.isCancelled {
                do {
                    let status = try await client.status(platform: platform, id: id)
                    guard let self, self.connectionIsCurrent else { return }
                    self.keep = status
                    if let recordId = self.recordId {
                        History.update(id: recordId) { $0.apply(status) }
                    }
                    self.keepChanged(status)
                    if KeepStatus.final.contains(status.status) { return }
                    failures = 0
                } catch {
                    failures += 1
                    if failures >= 3 { return }
                }
                try? await Task.sleep(nanoseconds: Self.pollInterval)
            }
        }
    }

    // MARK: Just for me

    /// Changes stay in the card until Done, including while offline.
    func chooseAudience(_ value: SaveAudience) {
        guard connectionIsCurrent, !closeRequested else { return }
        if audience != value { note = ""; recipient = nil }
        privacyTouched = true
        privacyError = nil
        justForMe = value != .everyone
        oneFriend = value == .friend
        if oneFriend, recipients == nil, let client {
            peopleTask?.cancel()
            peopleTask = Task { [weak self] in
                do {
                    let people = try await client.recipients()
                    guard !Task.isCancelled, let self, connectionIsCurrent else { return }
                    recipients = people
                } catch {
                    guard !Task.isCancelled, let self, connectionIsCurrent, oneFriend else { return }
                    privacyError = "Couldn’t load friends. Tap One friend to retry."
                }
            }
        }
    }

    func chooseRecipient(_ username: String) {
        guard connectionIsCurrent, !closeRequested, oneFriend, recipient != username,
              recipients?.contains(where: { $0.username == username }) == true else { return }
        note = ""
        recipient = username
    }

    // MARK: Send the file

    /// The post has, or will have, a video, photos or a sound your ADHX keeps.
    var canSend: Bool {
        guard let r = result, r.category != "text" else { return false }
        guard let keep else { return true }
        switch keep.status {
        case "off", "unavailable", "gone":
            return false
        case "kept":
            // Older servers don't count what they kept; the download decides.
            guard let k = keep.kept else { return true }
            return (k.videos ?? 0) + (k.photos ?? 0) + (k.audio ?? 0) > 0
        default:
            return true
        }
    }

    /// "Send the video": what's kept when the server has said, else the post's kind.
    var sendLabel: String {
        if keep?.status == "kept", let k = keep?.kept {
            if (k.videos ?? 0) > 0 { return "Send the video" }
            if (k.photos ?? 0) > 1 { return "Send the photos" }
            if (k.photos ?? 0) == 1 { return "Send the photo" }
            if (k.audio ?? 0) > 0 { return "Send the sound" }
        }
        switch result?.category {
        case "video": return "Send the video"
        case "photo": return "Send the photo"
        default: return "Send the file"
        }
    }

    /// Send: the kept file through the share sheet. Before it's kept, it waits
    /// for the copy and goes by itself.
    func send() {
        switch sending {
        case .waiting, .downloading: return
        default: break
        }
        if let status = keep?.status, ["waiting", "keeping", "retrying"].contains(status) {
            sending = .waiting
            return
        }
        startSend()
    }

    private func keepChanged(_ status: StatusResult) {
        guard sending == .waiting else { return }
        switch status.status {
        case "kept":
            startSend()
        case "off", "unavailable", "gone":
            sending = .failed("Your ADHX couldn’t keep a copy of this one.")
        default:
            break
        }
    }

    private func startSend() {
        guard let r = result, let client, let server, connectionIsCurrent else { return }
        sending = .downloading(nil)
        sendTask?.cancel()
        sendTask = Task { [weak self] in
            guard let post = try? await client.post(platform: r.platform, id: r.id) else {
                self?.sendFailed("Couldn’t reach your ADHX. Try again.")
                return
            }
            let export = await KeptFiles.download(post, server: server) { got, total in
                guard self?.sending != .idle else { return }
                self?.sending = .downloading(total > 0 ? min(Double(got) / Double(total), 1) : nil)
            }
            guard let self, !Task.isCancelled, !self.closeRequested else {
                export?.cleanup()
                return
            }
            guard let export, !export.files.isEmpty else {
                self.sendFailed("Couldn’t get it from your ADHX. Try again.")
                return
            }
            self.sending = .idle
            self.onSendFiles?(export.files.map(\.url)) { _ in
                // The files stay until the other app has taken them.
                export.cleanup()
                // Sending a file elsewhere is independent of the post audience.
            }
        }
    }

    private func sendFailed(_ message: String) {
        guard sending != .idle else { return }
        sending = .failed(message)
    }

    // MARK: Actions

    func requestClose(confirm: Bool = false) {
        guard !closeRequested else { return }
        if confirm, connectionIsCurrent, !confirmAudience() { return }
        closeRequested = true
    }

    /// The sheet has gone; stop polling and hand back to the system.
    func didClose() {
        pollTask?.cancel()
        sendTask?.cancel()
        peopleTask?.cancel()
        // The receipt and the exact audience are durable on this device. Let
        // a fast acknowledgement finish; a slow one mustn't hold the host app.
        Task { [self] in
            await waitForSave()
            finishOnce()
        }
        Task { [self] in
            try? await Task.sleep(nanoseconds: 350_000_000)
            finishOnce()
        }
    }

    private func finishOnce() {
        onFinish?()
        onFinish = nil
    }

    var hasTransfer: Bool { saveTask != nil || privacyTask != nil }
}

#if DEBUG
extension ShareFlow {
    /// The Saved card with a post and no network: `-adhxSharePreview saved|private`
    /// in the app (Debug builds), to look at the card in the simulator.
    static func preview(post: PhonePost, server: URL, private isPrivate: Bool) -> ShareFlow {
        let flow = ShareFlow()
        flow.server = server
        flow.link = post.sourceUrl
        flow.platform = post.platform
        flow.result = SaveResult(platform: post.platform, network: nil, id: post.postId, author: post.author.handle,
                                 authorName: post.author.name, text: post.text, category: post.kind,
                                 posterUrl: post.posterUrl, openPath: post.openPath, alreadySaved: false,
                                 savedAt: nil, isPrivate: isPrivate)
        flow.keep = StatusResult(status: "keeping", percent: isPrivate ? 55 : 40)
        flow.justForMe = isPrivate
        flow.phase = .saved
        return flow
    }
}

extension StatusResult {
    init(status: String, percent: Int?) {
        platform = nil
        id = nil
        self.status = status
        self.percent = percent
        quality = nil
        kept = nil
        step = nil
    }
}
#endif
