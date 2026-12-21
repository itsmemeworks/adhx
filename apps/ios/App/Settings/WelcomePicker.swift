import SwiftUI

/// A single invite or join request owns its draft. Keep choices on the
/// calling card so cancelling a search never hands them to another person.
struct WelcomePicker: View {
    @Binding var picks: [WelcomeVideo]
    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            HStack {
                Image(systemName: "play.rectangle.on.rectangle").foregroundStyle(Theme.accent)
                Text(picks.isEmpty ? "Pick a personal welcome" : "Edit welcome clips")
                Spacer()
                Text("\(picks.count)/3").foregroundStyle(Theme.inkSoft)
                Image(systemName: "chevron.right")
            }.font(Theme.sans(15, .semibold)).foregroundStyle(Theme.ink)
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .sheet(isPresented: $open) {
            WelcomeEditor(picks: $picks)
                .presentationDetents([.large]).presentationDragIndicator(.visible)
                .preferredColorScheme(.dark)
        }
    }
}

private struct WelcomeEditor: View {
    @Binding var picks: [WelcomeVideo]
    @State private var query = ""
    @State private var matches: [WelcomeVideo]?
    @State private var problem: String?
    @State private var retry = UUID()
    @Environment(\.dismiss) private var dismiss
    private var full: Bool { picks.count == 3 }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Pick up to three").font(Theme.serif(32))
                Spacer()
                Button("Done") { dismiss() }.font(Theme.sans(16, .bold)).foregroundStyle(Theme.accent)
                    .frame(minWidth: 44, minHeight: 44)
            }
            Text("These shared clips play first, in order. Only the person who joins sees your messages.")
                .font(Theme.sans(15)).foregroundStyle(Theme.inkSoft)
            if !full {
                TextField("Search your shared videos", text: $query)
                    .font(Theme.sans(16)).autocorrectionDisabled().textInputAutocapitalization(.never)
                    .padding(14).background(Theme.raised, in: RoundedRectangle(cornerRadius: 14))
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    ForEach(picks, id: \.key) { clip in selected(clip) }
                    if !full {
                        if let problem {
                            Text(problem).foregroundStyle(Theme.warn)
                            Button("Try again") { retry = UUID() }.foregroundStyle(Theme.accent)
                        } else if let matches {
                            let remaining = matches.filter { clip in !picks.contains(where: { $0.key == clip.key }) }
                            if remaining.isEmpty {
                                Text("No more shared videos here. Try a different search.")
                                    .font(Theme.sans(15)).foregroundStyle(Theme.inkSoft).padding(.top, 12)
                            }
                            ForEach(remaining, id: \.key) { clip in
                                Button {
                                    guard !full, !picks.contains(where: { $0.key == clip.key }) else { return }
                                    picks.append(clip)
                                } label: {
                                    HStack {
                                        summary(clip)
                                        Image(systemName: "plus.circle").font(.title2).foregroundStyle(Theme.accent)
                                    }.contentShape(Rectangle())
                                }.buttonStyle(.plain)
                            }
                        } else {
                            ProgressView().padding()
                        }
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .padding(20).background(Theme.surface.ignoresSafeArea()).foregroundStyle(Theme.ink)
        .task(id: query + retry.uuidString + String(full)) {
            guard !full, let connection = Store.captureConnection() else { return }
            problem = nil
            matches = nil
            do {
                if !query.isEmpty { try await Task.sleep(nanoseconds: 150_000_000) }
                let page = try await connection.client.welcomeVideos(query)
                guard !Task.isCancelled, connection.isCurrent else { return }
                matches = page
            } catch {
                if !Task.isCancelled && connection.isCurrent { problem = "Couldn’t load your videos." }
            }
        }
    }

    private func summary(_ clip: WelcomeVideo) -> some View {
        HStack(spacing: 12) {
            CoverImage(url: Store.server.flatMap { ADHXClient.resolve(clip.poster, against: $0) })
                .frame(width: 44, height: 56).clipShape(RoundedRectangle(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 4) {
                Text(clip.author).font(Theme.sans(14, .bold)).lineLimit(1)
                Text(clip.text).font(Theme.sans(13)).foregroundStyle(Theme.inkSoft)
                    .multilineTextAlignment(.leading).lineLimit(2)
            }
            Spacer(minLength: 0)
        }
    }

    private func selected(_ clip: WelcomeVideo) -> some View {
        VStack(spacing: 10) {
            HStack {
                Text("\((picks.firstIndex(where: { $0.key == clip.key }) ?? 0) + 1)")
                    .font(Theme.sans(16, .bold)).foregroundStyle(Theme.accent)
                summary(clip)
                Button { picks.removeAll { $0.key == clip.key } } label: {
                    Image(systemName: "xmark").frame(width: 44, height: 44)
                }.accessibilityLabel("Remove \(clip.author)")
            }
            TextField("Why you picked it (optional)", text: Binding(get: {
                picks.first(where: { $0.key == clip.key })?.note ?? ""
            }, set: { text in
                if let index = picks.firstIndex(where: { $0.key == clip.key }) {
                    picks[index].note = String(text.prefix(140))
                }
            })).font(Theme.sans(16)).padding(12).background(Theme.bg, in: RoundedRectangle(cornerRadius: 10))
        }
        .padding(10).background(Theme.raised, in: RoundedRectangle(cornerRadius: 20))
    }
}
