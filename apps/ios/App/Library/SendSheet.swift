import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Sending the file itself (board j4-4): the video or photos come down from
/// your ADHX with a progress line, then go out through WhatsApp, the
/// clipboard, Files, Photos or the system share sheet, so what your friend gets still plays
/// when the original link is long dead.
@MainActor
final class SendModel: ObservableObject {
    let post: PhonePost
    let server: URL
    @Published private(set) var received: Int64 = 0
    @Published private(set) var expected: Int64 = 0
    @Published private(set) var export: KeptFiles.Export?
    @Published private(set) var failed = false
    @Published private(set) var downloading = false
    private var attempt = UUID()
    private var task: Task<Void, Never>?

    /// "Or straight to your people": nil until it loads, or when this ADHX
    /// can't send (an older server, or a post you can't see).
    @Published private(set) var targets: SendTargets?
    /// People a send is on its way to.
    @Published private(set) var sendingTo: Set<String> = []
    /// Words for a send that didn't go.
    @Published private(set) var sendProblem: String?
    var onBadKey: () -> Void = {}

    init(post: PhonePost, server: URL) {
        self.post = post
        self.server = server
    }

    var fraction: Double {
        if export != nil { return 1 }
        return TransferProgress.fraction(received: received, expected: expected) ?? 0
    }

    /// Selecting an ADHX member never takes this path.
    func start(then use: @escaping () -> Void) {
        guard task == nil else { return }
        if export != nil { use(); return }
        failed = false
        downloading = true
        received = 0
        expected = 0
        let attempt = UUID()
        self.attempt = attempt
        task = Task { [weak self] in
            guard let self else { return }
            let result = await KeptFiles.download(post, server: server, recent: .shared) { [weak self] got, total in
                guard let self, self.attempt == attempt, downloading, got >= received else { return }
                received = got
                expected = total
            }
            if Task.isCancelled || self.attempt != attempt { result?.cleanup(); return }
            downloading = false
            task = nil
            if let result {
                export = result
                let size = result.files.reduce(Int64(0)) { sum, file in
                    sum + ((try? FileManager.default.attributesOfItem(atPath: file.url.path)[.size] as? Int64) ?? 0)
                }
                received = size
                expected = size
                use()
            } else {
                failed = true
            }
        }
    }

    func stop() {
        attempt = UUID()
        task?.cancel()
        task = nil
        downloading = false
    }

    // MARK: Straight to your people

    func loadTargets() async {
        guard targets == nil, let client = Store.client() else { return }
        do {
            targets = try await client.sendTargets(post.ref)
        } catch APIError.badKey {
            onBadKey()
        } catch {
            // 404: an older ADHX, or no save of it you can see. Leave the row out.
            targets = nil
        }
    }

    /// Sends the post to one person; their face gets a tick when it lands.
    func send(to person: SendPerson, message: String) async {
        guard let connection = Store.captureConnection(), let current = targets, current.sendable,
              (!person.has && !person.sent) || person.direct, !sendingTo.contains(person.username) else { return }
        sendingTo.insert(person.username)
        sendProblem = nil
        defer { sendingTo.remove(person.username) }
        do {
            let result = try await connection.client.sendPost(post.ref, to: [person.username],
                note: person.direct ? nil : message, direct: current.privateSend || person.direct, revoke: person.direct)
            guard connection.isCurrent else { return }
            let skipped = result.skipped.first { $0.username == person.username }
            update(person.username) { someone in
                if result.sent.contains(person.username) || skipped?.reason == "sent" {
                    someone.sent = !person.direct
                    someone.direct = !person.direct && current.privateSend
                }
                if skipped?.reason == "has" { someone.has = true }
            }
            if skipped?.reason == "unknown" { sendProblem = "\(person.displayName) isn’t on your ADHX any more." }
        } catch APIError.badKey {
            onBadKey()
        } catch APIError.server(status: 429, code: _, message: _) {
            sendProblem = "That’s a lot of sending. Try again in a minute."
        } catch let error as APIError {
            sendProblem = error.message
        } catch {
            sendProblem = APIError.offline.message
        }
    }

    private func update(_ username: String, _ change: (inout SendPerson) -> Void) {
        guard let current = targets else { return }
        var people = current.people
        if let index = people.firstIndex(where: { $0.username == username }) { change(&people[index]) }
        var updated = SendTargets(sendable: current.sendable, people: people)
        updated.privateSend = current.privateSend
        targets = updated
    }
}

struct SendSheet: View {
    @StateObject private var model: SendModel
    let say: (String) -> Void
    @Environment(\.dismiss) private var systemDismiss
    @Environment(\.boardDismiss) private var boardDismiss
    private var dismiss: SheetCloser { SheetCloser(board: boardDismiss, system: systemDismiss) }
    @State private var composing: Composer?
    @State private var selected: SendPerson?
    @State private var message = ""

    init(post: PhonePost, server: URL, say: @escaping (String) -> Void) {
        _model = StateObject(wrappedValue: SendModel(post: post, server: server))
        self.say = say
    }

    private var post: PhonePost { model.post }
    private var ready: Bool { model.export != nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            // The board's ×, so the sheet can be closed without knowing to swipe it.
            HStack {
                Spacer(minLength: 0)
                CloseButton { dismiss() }
            }
            .padding(.bottom, -6)
            card
            Text("SEND VIA")
                .font(Theme.sans(12, .heavy))
                .tracking(0.96)
                .foregroundStyle(Theme.inkFaint)
                .padding(.top, 6)
                .accessibilityAddTraits(.isHeader)
            HStack(alignment: .top, spacing: 0) {
                target("WhatsApp", mark: AnyView(
                    SVGShape(data: NetworkPaths.whatsapp).fill(Theme.ink).frame(width: 24, height: 24)
                )) { sendToWhatsApp() }
                Spacer(minLength: 4)
                target("Copy", icon: "doc.on.doc") { copyFiles() }
                Spacer(minLength: 4)
                target("Files", icon: "folder") { open(.files) }
                if post.kind != "audio" {
                    Spacer(minLength: 4)
                    target("Save to Photos", icon: "photo") { saveToPhotos() }
                }
                Spacer(minLength: 4)
                target("More", icon: "ellipsis") { open(.more) }
            }
            if let targets = model.targets, !targets.sendable || !targets.people.isEmpty {
                yourPeople(targets)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .padding(.bottom, 20)
        .task { await model.loadTargets() }
        .alert(selected?.direct == true ? "Remove private access?" : "Send to @\(selected?.username ?? "")?",
               isPresented: Binding(get: { selected != nil }, set: { if !$0 { selected = nil } }), presenting: selected) { person in
            if !person.direct { TextField("Private message (optional)", text: $message) }
            Button("Cancel", role: .cancel) { message = "" }
            Button(person.direct ? "Remove" : "Send", role: person.direct ? .destructive : nil) {
                let text = String(message.prefix(140))
                message = ""
                Task { await model.send(to: person, message: text) }
            }
        } message: { person in
            if person.direct {
                Text("Removes this delivery for @\(person.username). Copies already saved won’t change.")
            } else if model.targets?.privateSend == true {
                Text("Only this friend receives the post and message. Your note stays private.")
            } else {
                Text("Only they get your message. The original post stays shared.")
            }
        }
        .onDisappear {
            model.stop()
            if composing == nil { model.export?.cleanup() }
        }
        .sheet(item: $composing) { composer in
            composerView(composer)
                .ignoresSafeArea()
                .presentationDetents(composer == .more ? [.medium, .large] : [.large])
        }
    }

    // MARK: The file

    private var card: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 14) {
                // An upright poster, 54 × 96, with the kind on a small dark disc.
                CoverImage(url: ADHXClient.resolve(post.posterUrl ?? (post.kind == "photo" ? post.media.first?.url : nil), against: model.server))
                    .frame(width: 54, height: 96)
                    // 22 − 14 inset − 1 border is under 8, so 8: follows the card's curve.
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(alignment: .bottomLeading) {
                        Image(systemName: post.kind == "photo" ? "photo" : "video")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 22, height: 22)
                            .background(Circle().fill(.black.opacity(0.6)))
                            .padding(4)
                    }
                VStack(alignment: .leading, spacing: 6) {
                    Text(title)
                        .font(Theme.sans(17, .heavy))
                        .foregroundStyle(Theme.ink)
                        .accessibilityAddTraits(.isHeader)
                    Text(detail)
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.inkSoft)
                        .lineSpacing(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(stateLine)
                        .font(Theme.sans(12, .semibold))
                        .foregroundStyle(model.failed ? Theme.warn : Theme.ink)
                    Spacer(minLength: 8)
                    if let sizeLine {
                        Text(sizeLine)
                            .font(Theme.sans(12))
                            .monospacedDigit()
                            .foregroundStyle(Theme.inkFaint)
                    }
                }
                if model.downloading {
                    if model.expected > 0 {
                        ProgressView(value: model.fraction).tint(Theme.accent)
                    } else {
                        ProgressView().tint(Theme.accent).accessibilityLabel("Downloading")
                    }
                    Button("Cancel download") { model.stop() }
                        .font(Theme.sans(14, .semibold))
                        .foregroundStyle(Theme.ink)
                        .frame(minHeight: 44)
                }
            }
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Theme.raised.opacity(0.6)))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(.white.opacity(0.06)))
    }

    private var title: String {
        switch post.kind {
        case "photo": return post.media.count > 1 ? "Share photos" : "Share photo"
        case "audio": return "Share audio"
        default: return "Share video"
        }
    }

    // The original post dimensions can differ from the actual kept copy.
    private var detail: String {
        "Choose an app to send the file, or a person to send it in ADHX."
    }

    private var stateLine: String {
        if model.failed { return "Couldn’t get the file. Tap a destination to retry." }
        if ready { return "Ready to send" }
        if !model.downloading { return "Downloads only when you choose an app." }
        if model.expected <= 0 { return "Downloading…" }
        return "Downloading · \(Int((model.fraction * 100).rounded()))%"
    }

    /// "9.6 of 12 MB".
    private var sizeLine: String? {
        guard !model.failed, ready || model.downloading else { return nil }
        if model.expected <= 0 { return model.received > 0 ? Self.megabytes(model.received) : nil }
        if ready { return Self.megabytes(model.expected) }
        let got = Double(model.received) / 1_000_000
        return String(format: got < 10 ? "%.1f" : "%.0f", got) + " of " + Self.megabytes(model.expected)
    }

    private static func megabytes(_ bytes: Int64) -> String {
        let mb = Double(bytes) / 1_000_000
        if mb < 1 { return "\(max(1, Int((Double(bytes) / 1000).rounded()))) KB" }
        return String(format: mb < 10 ? "%.1f MB" : "%.0f MB", mb)
    }

    // MARK: Straight to your people

    /// "OR STRAIGHT TO YOUR PEOPLE": a face each; tap one to send it to
    /// them. Someone who has it already is dimmed, and said so.
    private func yourPeople(_ targets: SendTargets) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(targets.privateSend ? "SEND PRIVATELY" : "OR STRAIGHT TO YOUR PEOPLE")
                .font(Theme.sans(12, .heavy))
                .tracking(0.72)
                .foregroundStyle(Theme.inkFaint)
                .accessibilityAddTraits(.isHeader)
            if !targets.sendable {
                Text("Just for you. Share it first to send it.")
                    .font(Theme.sans(14))
                    .foregroundStyle(Theme.inkSoft)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                if targets.people.contains(where: \.direct) {
                    Text("Tap a private send with a tick to remove access.")
                        .font(Theme.sans(13)).foregroundStyle(Theme.inkSoft)
                }
                // The boards' row: the note beside the faces while they fit, else under them.
                let note = targets.alreadyLine
                if targets.people.count <= 4, (note?.count ?? 0) <= 22 {
                    HStack(alignment: .center, spacing: 18) {
                        ForEach(targets.people) { personButton($0) }
                        if let note { alreadyNote(note).frame(maxWidth: .infinity, alignment: .trailing) }
                    }
                } else {
                    ScrollView(.horizontal) {
                        HStack(alignment: .top, spacing: 18) {
                            ForEach(targets.people) { personButton($0) }
                        }
                        .padding(.horizontal, 16)
                    }
                    .scrollIndicators(.hidden)
                    .padding(.horizontal, -16)
                    if let note { alreadyNote(note) }
                }
                if let problem = model.sendProblem {
                    Text(problem)
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.warn)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(.top, 4)
    }

    private func alreadyNote(_ text: String) -> some View {
        Text(text)
            .font(Theme.sans(12))
            .lineSpacing(2)
            .foregroundStyle(Theme.inkFaint)
            .multilineTextAlignment(.trailing)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func personButton(_ person: SendPerson) -> some View {
        let busy = model.sendingTo.contains(person.username)
        return Button {
            message = ""
            selected = person
        } label: {
            VStack(spacing: 6) {
                Face(saver: person.asSaver, server: model.server, size: 52, ring: .clear)
                    .overlay(alignment: .bottomTrailing) {
                        if person.sent {
                            Image(systemName: "checkmark")
                                .font(.system(size: 11, weight: .heavy))
                                .foregroundStyle(.black)
                                .frame(width: 22, height: 22)
                                .background(Circle().fill(Theme.accent))
                                .overlay(Circle().strokeBorder(Theme.surface, lineWidth: 2))
                                .offset(x: 4, y: 4)
                                .transition(.scale.combined(with: .opacity))
                        } else if busy {
                            RingSpinner(size: 18, lineWidth: 2)
                                .padding(2)
                                .background(Circle().fill(Theme.surface))
                                .offset(x: 4, y: 4)
                        }
                    }
                Text(person.displayName)
                    .font(Theme.sans(12, .semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
            }
            .frame(minWidth: 52)
            .opacity(person.has ? 0.4 : 1)
            .animation(.spring(response: 0.3, dampingFraction: 0.7), value: person.sent)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // Not `.disabled`: that would dim a face that just got its tick.
        .allowsHitTesting(!busy && (person.direct || (!person.has && !person.sent)))
        .accessibilityLabel(person.displayName)
        .accessibilityValue(person.has ? "Already has it" : person.sent ? "Sent" : busy ? "Sending" : "")
        .accessibilityHint(person.direct ? "Remove private access" : person.has || person.sent ? "" : "Sends it to \(person.displayName)")
    }

    // MARK: Where it goes

    private func target(_ title: String, icon: String, action: @escaping () -> Void) -> some View {
        target(title, mark: AnyView(Image(systemName: icon)
            .font(.system(size: 22, weight: .regular))
            .foregroundStyle(Theme.ink)), action: action)
    }

    private func target(_ title: String, mark: AnyView, action: @escaping () -> Void) -> some View {
        Button { model.start(then: action) } label: {
            VStack(spacing: 8) {
                mark
                    .frame(maxWidth: 60, minHeight: 52, maxHeight: 60)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Theme.plate))
                Text(title)
                    .font(Theme.sans(12, .semibold))
                    .foregroundStyle(Theme.ink)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity)
            .opacity(model.downloading ? 0.45 : 1)
        }
        .buttonStyle(.plain)
        .disabled(model.downloading)
        .accessibilityLabel(title)
        .accessibilityHint(ready ? "" : "Downloads the file first")
    }

    private enum Composer: String, Identifiable {
        case files, more
        var id: String { rawValue }
    }

    private func open(_ composer: Composer) {
        guard model.export != nil else { return }
        composing = composer
    }

    /// Straight into WhatsApp with the file. WhatsApp takes one file this way;
    /// an album, or a phone without WhatsApp, gets the share sheet instead.
    private func sendToWhatsApp() {
        guard let files = model.export?.files, !files.isEmpty else { return }
        if files.count == 1, WhatsApp.installed, WhatsApp.open(files[0].url, kind: post.kind) { return }
        composing = .more
    }

    /// The file itself on the clipboard, to paste into any chat.
    private func copyFiles() {
        guard let files = model.export?.files, !files.isEmpty else { return }
        guard ClipboardFiles.put(files) else {
            say("Couldn’t copy that. Free some space and try again.")
            return
        }
        say(files.count > 1 ? "Photos copied. Paste them into any chat." : "Copied. Paste it into any chat.")
        dismiss()
    }

    private func saveToPhotos() {
        guard let export = model.export else { return }
        Task {
            let words = await SaveToPhotos.save(export)
            say(words)
            dismiss()
        }
    }

    @ViewBuilder
    private func composerView(_ composer: Composer) -> some View {
        let urls = model.export?.files.map(\.url) ?? []
        // Sent: the send sheet's done too. Cancelled: back to the choices.
        let finish: (Bool) -> Void = { sent in
            composing = nil
            if sent { dismiss() }
        }
        switch composer {
        case .files: FileExporter(files: urls, finish: finish)
        case .more: SystemShare(files: urls, finish: finish)
        }
    }
}

// MARK: - Files and the share sheet

private struct FileExporter: UIViewControllerRepresentable {
    let files: [URL]
    let finish: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(finish: finish) }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let controller = UIDocumentPickerViewController(forExporting: files, asCopy: true)
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let finish: (Bool) -> Void
        init(finish: @escaping (Bool) -> Void) { self.finish = finish }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { finish(true) }
        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(false) }
    }
}

private struct SystemShare: UIViewControllerRepresentable {
    let files: [URL]
    let finish: (Bool) -> Void

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: files, applicationActivities: nil)
        controller.completionWithItemsHandler = { _, completed, _, _ in finish(completed) }
        return controller
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// WhatsApp's own way in for a file: a copy with its extension, offered
/// only to WhatsApp ("net.whatsapp.image" / "movie" / "audio").
@MainActor
private enum WhatsApp {
    /// Needs `whatsapp` in LSApplicationQueriesSchemes.
    static var installed: Bool {
        URL(string: "whatsapp://app").map { UIApplication.shared.canOpenURL($0) } ?? false
    }

    /// Kept while WhatsApp's menu is up.
    private static var interaction: UIDocumentInteractionController?

    static func open(_ file: URL, kind: String) -> Bool {
        let (ext, uti): (String, String) = switch kind {
        case "photo": ("wai", "net.whatsapp.image")
        case "audio": ("waa", "net.whatsapp.audio")
        default: ("wam", "net.whatsapp.movie")
        }
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent("adhx-whatsapp.\(ext)")
        try? FileManager.default.removeItem(at: copy)
        guard (try? FileManager.default.copyItem(at: file, to: copy)) != nil,
              let top = topController() else { return false }
        let controller = UIDocumentInteractionController(url: copy)
        controller.uti = uti
        interaction = controller
        let anchor = CGRect(x: top.view.bounds.midX, y: top.view.bounds.maxY - 80, width: 1, height: 1)
        return controller.presentOpenInMenu(from: anchor, in: top.view, animated: true)
    }

    private static func topController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        var top = scene?.windows.first(where: \.isKeyWindow)?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
}

/// Files on the clipboard outlive this sheet: the app you paste into reads
/// them whenever the paste happens, long after the sheet (and its download
/// folder) is gone. So the clipboard gets its own copies (APFS clones, so no
/// extra space), kept for an hour, as long as the clipboard item itself lasts.
/// The next copy replaces them, and the app sweeps any past their hour.
enum ClipboardFiles {
    static let lifetime: TimeInterval = 60 * 60

    private static var root: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("adhx-clipboard", isDirectory: true)
    }

    /// Puts copies of the files on the clipboard. False when they couldn't be copied.
    static func put(_ files: [KeptFiles.File]) -> Bool {
        // The clipboard holds one thing at a time.
        sweep(everything: true)
        let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        guard (try? FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )) != nil else { return false }
        var providers: [NSItemProvider] = []
        for file in files {
            let copy = directory.appendingPathComponent(file.url.lastPathComponent)
            guard (try? FileManager.default.copyItem(at: file.url, to: copy)) != nil,
                  let provider = NSItemProvider(contentsOf: copy) else { continue }
            providers.append(provider)
        }
        guard !providers.isEmpty else {
            try? FileManager.default.removeItem(at: directory)
            return false
        }
        UIPasteboard.general.setItemProviders(providers, localOnly: false,
                                              expirationDate: Date().addingTimeInterval(lifetime))
        return true
    }

    /// Removes clipboard copies past their hour (all of them with `everything`).
    static func sweep(everything: Bool = false) {
        guard let folders = try? FileManager.default.contentsOfDirectory(
            at: root, includingPropertiesForKeys: [.creationDateKey]) else { return }
        let cutoff = Date().addingTimeInterval(-lifetime)
        for folder in folders {
            let made = (try? folder.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
            if everything || made < cutoff { try? FileManager.default.removeItem(at: folder) }
        }
    }
}
