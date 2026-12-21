import SwiftUI

/// A new save has no audience yet. Never apply a private delivery's
/// message as a public note when someone changes their mind.
struct KeepSheet: View {
    let post: PhonePost
    let keep: (Bool, String?, String) -> Void
    @State private var audience: SaveAudience
    @State private var people: [SendPerson]?
    @State private var selected: String?
    @State private var message = ""
    @State private var failed = false
    @State private var attempt = UUID()
    @Environment(\.dismiss) private var dismiss

    init(post: PhonePost, keep: @escaping (Bool, String?, String) -> Void) {
        self.post = post
        self.keep = keep
        let startPrivate = post.directOnly || post.whyReasons.first?.welcome != nil || Prefs.justForMeByDefault
        _audience = State(initialValue: startPrivate ? .mine : .everyone)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Save to ADHX").font(Theme.serif(32))
                    Spacer()
                    CloseButton { dismiss() }
                }
                if post.directOnly {
                    Label("Save a private copy from the original post. The sender’s message stays in Sent to me.", systemImage: "lock")
                        .font(Theme.sans(15)).foregroundStyle(Theme.inkSoft)
                } else {
                    AudienceChoice(selection: audience, people: people, recipient: selected, choose: { value in
                        if value != audience { selected = nil; message = "" }
                        if failed { attempt = UUID() }
                        audience = value
                    }, select: { name in
                        if selected != name { message = ""; selected = name }
                    }, failed: failed)
                    if audience == .friend && failed {
                        Text("Couldn’t load friends. Tap One friend to retry.")
                            .font(Theme.sans(14)).foregroundStyle(Theme.warn)
                    }
                    if selected != nil {
                        TextField("Private message (optional)", text: $message)
                            .font(Theme.sans(16)).padding().background(Theme.bg, in: RoundedRectangle(cornerRadius: 12))
                            .onChange(of: message) { _, value in message = String(value.prefix(140)) }
                    }
                }
                Button(audience == .friend ? "Send privately" : "Save") {
                    keep(post.directOnly || audience != .everyone, selected, message)
                    dismiss()
                }
                .buttonStyle(PillButtonStyle(kind: .primary))
                .disabled(audience == .friend && selected == nil)
                .opacity(audience == .friend && selected == nil ? 0.48 : 1)
            }
            .padding(20)
        }
        .scrollDismissesKeyboard(.interactively)
        .task(id: audience.rawValue + attempt.uuidString) {
            guard audience == .friend, people == nil, let captured = Store.captureConnection() else { return }
            failed = false
            let result = try? await captured.client.recipients()
            guard !Task.isCancelled, captured.isCurrent else { return }
            people = result
            failed = result == nil
        }
    }
}
