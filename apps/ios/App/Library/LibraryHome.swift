import SwiftUI
import UIKit

/// The three parts of Home, in the row under the top bar.
enum HomeTab: String, CaseIterable, Identifiable {
    case new, channels, live
    var id: String { rawValue }
    var title: String {
        switch self {
        case .new: return "Home"
        case .channels: return "Channels"
        case .live: return "Live"
        }
    }
}

/// Home: New (the friends feed, full screen), Channels and Live, under a top
/// bar with Shared lately, Search and Settings. On a server without the feed
/// yet, New plays your saves as before.
struct LibraryHome: View {
    @EnvironmentObject private var model: AppModel
    @StateObject private var library = LibraryModel()
    @StateObject private var feed = FeedModel()
    @StateObject private var channels = ChannelsModel()
    @StateObject private var live = LiveModel()
    @StateObject private var doing = DoingModel()
    /// A tapped "… is live" notification.
    @ObservedObject private var alerts = AlertCenter.shared
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var tab: HomeTab = .new
    @State private var clean = false
    @State private var scrubbing = false
    @State private var jumpTo: String?
    @State private var onFirst = true
    /// The post whose "Why this one" sheet is up.
    @State private var why: PhonePost?
    /// "What's in your feed" is up.
    @State private var filtering = false
    @State private var searchingSent = false
    @State private var sentText = ""
    /// The top bar and tabs, measured, so what's under them starts below.
    @State private var headerHeight: CGFloat = 112
    /// Home is the screen on top (not under Settings or Search).
    @State private var onScreen = false
    /// The "On their way" sheet is up.
    @State private var showingDoing = false
    /// Everything your ADHX is doing, pushed from that sheet.
    @State private var seeAllDoing = false
    /// Up next, the lineup in its three parts, is up.
    @State private var showingUpNext = false

    /// Keep streams and the small processing summary limited to visible Home.
    private var watchingDoing: Bool { onScreen && scenePhase == .active && tab == .new }

    private var watchingInbox: Bool {
        watchingDoing && !model.welcome && feed.inbox != nil && !feed.unsupported
    }

    /// The player has its send sheet up.
    @State private var playerSheet = false
    /// The player's showing a message ("Words copied"): it takes the pill's place.
    @State private var playerToast = false

    /// The player's own buttons are hidden (Hide, or dragging through a video),
    /// or its sheet is over everything.
    private var playerChromeHidden: Bool { tab == .new && (clean || scrubbing || playerSheet) }

    var body: some View {
        ZStack(alignment: .top) {
            Group {
                switch tab {
                case .new:
                    newTab
                case .channels:
                    if let server = model.server {
                        ChannelsView(model: channels, server: server)
                            .safeAreaPadding(.top, headerHeight)
                    }
                case .live:
                    if let server = model.server {
                        LiveView(model: live, server: server)
                            .safeAreaPadding(.top, headerHeight)
                    }
                }
            }
            .transition(.opacity)
            .onPreferenceChange(PlayerSheetUp.self) { up in playerSheet = up }
            .onPreferenceChange(PlayerToastUp.self) { up in playerToast = up }
            if !playerChromeHidden {
                header
                if tab == .new, let welcome = welcomeSelection, !playerToast {
                    welcomeBar(welcome).padding(.top, headerHeight + 6)
                } else if let strip = lineupStrip {
                    strip
                        .padding(.horizontal, 16)
                        .padding(.top, headerHeight + 8)
                }
                if tab == .new && !playerToast {
                    newPills.padding(.top, headerHeight + secondaryInset)
                }
            }
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: library.preparing)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: doing.onTheirWay)
        .background(Theme.bg.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .task {
            let app = model
            let badKey: () -> Void = { [weak app] in app?.disconnect() }
            library.onBadKey = badKey
            feed.onBadKey = badKey
            channels.onBadKey = badKey
            live.onBadKey = badKey
            doing.onBadKey = badKey
            async let saves: Void = library.reload()
            async let blend: Void = feed.reload()
            async let rows: Void = channels.reload()
            async let moments: Void = live.reload()
            _ = await (saves, blend, rows, moments)
            await feed.loadTypes()
        }
        .onAppear {
            onScreen = true
            model.startPolling()
        }
        .onDisappear {
            onScreen = false
            model.stopPolling()
            feed.pause()
        }
        .onChange(of: watchingDoing, initial: true) { _, watching in
            if watching { doing.watch("player") } else { doing.unwatch("player") }
        }
        .task(id: watchingInbox) {
            guard watchingInbox, let connection = Store.captureConnection() else { return }
            await LiveUpdates.follow(client: InboxChanges(client: connection.client),
                                     fallback: 20_000_000_000, refreshImmediately: false,
                                     active: { connection.isCurrent },
                                     refresh: { await feed.checkInbox() })
        }
        .onChange(of: tab) { old, new in
            if old == .new { feed.pause() }
            if old == .channels { channels.openFriend = nil }
            if new == .channels { Task { await channels.reload() } }
            if new == .live { Task { await live.reload() } }
            clean = false
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                // New shares land in your saves; pick them up when you come back.
                Task { await library.reload() }
                if feed.items.isEmpty || feed.loadError != nil {
                    Task { await feed.reload() }
                } else {
                    Task { await feed.cameBack() }
                }
            } else {
                feed.wentAway()
                Task { await feed.flushSeen() }
            }
        }
        // Saves on their way: look again every 15 s until they've landed.
        .task(id: library.preparing > 0) {
            while library.preparing > 0, !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 15_000_000_000)
                guard !Task.isCancelled else { return }
                await library.reload()
            }
        }
        .onChange(of: alerts.tuneIn, initial: true) { _, moment in
            guard let moment else { return }
            alerts.tuneIn = nil
            why = nil
            live.tuneIn = moment
            switchTab(.live)
        }
        .boardSheet(item: $why, height: 600) { post in
            if let server = model.server {
                WhySheet(post: post, server: server, mode: feed.mode, choose: { mode in
                    Task { await feed.setMode(mode) }
                }, filter: { filtering = true },
                   weights: feed.weights, weighing: feed.weighing, weightError: feed.weightError,
                   setWeight: { username, weight in Task { await feed.setWeight(username, weight) } },
                   openPost: { ref in model.open(ref) })
                .task { await feed.loadWeights() }
            }
        }
        .boardSheet(isPresented: $showingUpNext, height: 660) {
            if let server = model.server {
                UpNextSheet(feed: feed, server: server) { key in jumpTo = key }
            }
        }
        .boardSheet(isPresented: $showingDoing, height: 540) {
            if let server = model.server {
                OnTheirWaySheet(doing: doing, server: server) {
                    showingDoing = false
                    seeAllDoing = true
                }
            }
        }
        .boardSheet(isPresented: $filtering, height: 660) {
            FeedFilterSheet(types: feed.types, mode: feed.mode, newCount: newBadge, hidden: feed.hidden,
                            setTypes: { types in Task { await feed.setTypes(types) } },
                            choose: { mode in Task { await feed.setMode(mode) } })
        }
        .sheet(isPresented: $searchingSent) {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Text("Sent to me").font(Theme.serif(34))
                    Spacer()
                    CloseButton { searchingSent = false }
                }
                TextField("Friend, message or post", text: $sentText)
                    .font(Theme.sans(17)).textInputAutocapitalization(.never)
                    .submitLabel(.search).onSubmit(findSent)
                    .padding().background(Theme.bg, in: RoundedRectangle(cornerRadius: 16))
                Button(sentText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Show all" : "Search", action: findSent)
                    .buttonStyle(PillButtonStyle(kind: .primary))
                if !feed.sentQuery.isEmpty {
                    Button("Clear search") { sentText = ""; findSent() }
                        .font(Theme.sans(15, .bold)).foregroundStyle(Theme.accent)
                }
            }
            .padding(20).presentationDetents([.height(300), .large]).frostedSheet()
        }
        .navigationDestination(isPresented: $seeAllDoing) {
            if let server = model.server {
                DoingScreen(doing: doing, server: server)
            }
        }
    }

    // MARK: New

    private func findSent() {
        searchingSent = false
        Task { await feed.searchSent(sentText) }
    }

    private var secondaryInset: CGFloat {
        if welcomeSelection != nil { return 64 }
        if feed.mode == .sent || feed.mode == .weekly { return 58 }
        return lineupStrip == nil ? 6 : 44
    }

    private var welcomeSelection: PhonePost? {
        guard feed.mode == .new, !model.welcome, feed.items.indices.contains(feed.currentIndex),
              feed.items[feed.currentIndex].whyReasons.first?.welcome != nil else { return nil }
        return feed.items[feed.currentIndex]
    }

    private func welcomeBar(_ current: PhonePost) -> some View {
        HStack(spacing: 6) {
            let picks = feed.items.prefix(3).filter { $0.whyReasons.first?.welcome != nil }
            let label = current.why ?? "Picked for you"
            Text(picks.count > 1 && label.hasSuffix(" picked this for you")
                ? String(label.dropLast(" picked this for you".count)) + " picked these for you" : label).lineLimit(2)
                .font(Theme.sans(14, .bold)).foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
            ForEach(picks, id: \.key) { pick in
                Button { jumpTo = pick.key } label: {
                    CoverImage(url: model.server.flatMap { ADHXClient.resolve(pick.posterUrl, against: $0) })
                        .frame(width: 40, height: 44).clipShape(RoundedRectangle(cornerRadius: 9))
                        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(current.key == pick.key ? Theme.accent : .clear, lineWidth: 2))
                }
                .accessibilityLabel("Play pick \(pick.whyReasons.first?.welcome ?? 1)")
                .accessibilityAddTraits(current.key == pick.key ? .isSelected : [])
            }
        }
        .padding(.vertical, 5).padding(.leading, 14).padding(.trailing, 6)
        .frosted(RoundedRectangle(cornerRadius: 16), dim: 0.6)
        .padding(.horizontal, 16)
    }

    private var emptyCaption: String {
        switch feed.mode {
        case .mine: return "Share something from another app and it lands here."
        case .sent: return feed.sentQuery.isEmpty ? "Posts friends send you stay here, even after you watch." : "Try a different name, message or post."
        case .weekly: return "When friends share posts, see up to seven from the last seven days here."
        default: return "Your people haven’t saved anything yet. Give them a nudge."
        }
    }

    @ViewBuilder
    private var newTab: some View {
        if let server = model.server {
            if feed.unsupported {
                savesPlayer(server)
            } else if !feed.loadedOnce {
                HStack { Spacer(); RingSpinner(size: 34, lineWidth: 3); Spacer() }
                    .frame(maxHeight: .infinity)
            } else if let error = feed.loadError, feed.items.isEmpty {
                EmptyNote(title: "Can’t load Home", message: error) { Task { await feed.reload() } }
                    .padding(.top, headerHeight)
                    .frame(maxHeight: .infinity, alignment: .top)
            } else if feed.items.isEmpty && feed.mode != .new && feed.mode != .everyone {
                VStack(alignment: .leading, spacing: 0) {
                    EmptyNote(title: feed.sentQuery.isEmpty ? "Nothing here yet" : "No matches", message: emptyCaption)
                    Button("Back to Home") { Task { await feed.setMode(.new) } }
                        .buttonStyle(PillButtonStyle(kind: .outline, height: 44, fullWidth: false))
                        .padding(.horizontal, 20)
                        .padding(.top, 14)
                }
                .padding(.top, headerHeight + secondaryInset)
                .frame(maxHeight: .infinity, alignment: .top)
            } else if feed.items.isEmpty && feed.nothingYet {
                // Nobody has saved anything new yet: not "all caught up". Your own
                // saves still play (a new ADHX starts with just you).
                VStack(alignment: .leading, spacing: 0) {
                    EmptyNote(title: "Nothing new yet.", message: "Save something for your people to find.")
                    Button("Check again") { Task { await feed.checkAgain() } }
                        .buttonStyle(PillButtonStyle(kind: .outline, height: 44, fullWidth: false))
                        .padding(.horizontal, 20)
                        .disabled(feed.loading)
                    Button("Play my saves") { Task { await feed.setMode(.mine) } }
                        .buttonStyle(PillButtonStyle(kind: .outline, height: 44, fullWidth: false))
                        .padding(.horizontal, 20)
                        .padding(.top, 14)
                }
                .padding(.top, headerHeight)
                .frame(maxHeight: .infinity, alignment: .top)
            } else if feed.items.isEmpty {
                caughtUp(server, topInset: headerHeight + 40)
            } else if model.welcome {
                // "Connected to your ADHX" covers Home: nothing plays, moves on
                // or counts as seen until Start watching.
                Theme.stage.ignoresSafeArea()
            } else {
                PlayerView(posts: feed.items, server: server, clean: $clean, scrubbing: $scrubbing,
                           jumpTo: $jumpTo, start: feed.currentKey,
                           extras: PlayerExtras(onWhy: { why = $0 }, toastTop: headerHeight + 6,
                                                endPage: feed.atEnd ? AnyView(caughtUp(server, topInset: endPageTop)) : nil,
                                                count: feed.sections == nil ? nil : { post in
                                                    // The strip under the tabs already names the part.
                                                    feed.spot(for: post.key).map { spot in
                                                        QueueCount(text: "\(spot.position) of \(spot.count)",
                                                                   label: "\(spot.section.title), \(spot.position) of \(spot.count)") {
                                                            showingUpNext = true
                                                        }
                                                    }
                                                })) { index in
                    feed.shown(index)
                }
                .id(feed.presentation)
            }
        }
    }

    @ViewBuilder private func caughtUp(_ server: URL, topInset: CGFloat) -> some View {
        if feed.mode == .sent || feed.mode == .weekly {
            VStack(spacing: 20) {
                Text(feed.mode == .weekly ? "That’s your week" : "That’s everything sent to you")
                    .font(Theme.serif(34)).multilineTextAlignment(.center)
                Button("Back to Home") { Task { await feed.setMode(.new) } }
                    .buttonStyle(PillButtonStyle(kind: .primary))
            }
            .padding(30).frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.bg)
        } else {
        CaughtUpView(people: feed.sessionPeople, watched: feed.items.count, server: server,
                     browseChannels: { switchTab(.channels) },
                     seeLive: { switchTab(.live) },
                     watchAgain: {
                         Task { jumpTo = await feed.replay() }
                     },
                     checkAgain: { Task { await feed.checkAgain() } }, checking: feed.loading,
                     topInset: topInset,
                     hidden: feed.hidden,
                     showHidden: { Task { await feed.setTypes(feed.types.union(feed.hidden.keys)) } },
                     covers: feed.items.compactMap { ADHXClient.resolve($0.posterUrl, against: server) })
        }
    }

    /// The end page is full screen (under the status bar), so it clears that too.
    private var endPageTop: CGFloat {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        return headerHeight + (window?.safeAreaInsets.top ?? 59) + 40
    }

    private func switchTab(_ to: HomeTab) {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) { tab = to }
    }

    /// Under the bar on New: saves on their way (and, without the feed, new saves).
    @ViewBuilder
    private var newPills: some View {
        if feed.hasDelivery {
            Button { Task { await feed.openDelivery() } } label: {
                Label("New in Sent to me", systemImage: "paperplane.fill")
                    .font(Theme.sans(14, .heavy))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .background(Capsule().fill(Theme.accent))
            }
            .disabled(feed.loading)
        } else if feed.unsupported {
            if library.newAtTop > 0 && !onFirst {
                Button {
                    jumpTo = library.saves.first?.key
                    library.newAtTop = 0
                } label: {
                    Label(library.newAtTop == 1 ? "1 new save" : "\(library.newAtTop) new saves",
                          systemImage: "arrow.up")
                        .font(Theme.sans(14, .heavy))
                        .foregroundStyle(.black)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 40)
                        .background(Capsule(style: .continuous).fill(Theme.accent))
                }
                .transition(.opacity)
            } else if !library.saves.isEmpty {
                onTheirWay
            }
        } else if !feed.items.isEmpty && feed.currentIndex < feed.items.count && welcomeSelection == nil {
            // Not over "You're all caught up": its Gob sits there.
            onTheirWay
        }
    }

    /// Posts being kept and learned (`/api/app/doing`), opening the sheet; on
    /// an older server, the saves still on their way.
    @ViewBuilder
    private var onTheirWay: some View {
        if !doing.unsupported {
            if doing.onTheirWay > 0 {
                Button {
                    showingDoing = true
                } label: {
                    OnTheirWayPill(moving: doing.moving, needsYou: doing.needsYou)
                }
                .buttonStyle(.plain)
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        } else if library.preparing > 0 {
            PreparingPill(count: library.preparing)
                .transition(.opacity.combined(with: .move(edge: .top)))
        }
    }

    /// New's lineup strip, over the player while a lineup post is on screen.
    private var lineupStrip: LineupStrip? {
        guard tab == .new, let counts = feed.sections, feed.currentIndex < feed.items.count,
              feed.lineupParts.count > 0 else { return nil }
        return LineupStrip(parts: feed.lineupParts, counts: counts,
                           spot: feed.currentKey.flatMap { feed.spot(for: $0) })
    }

    /// The New tab's badge: unseen posts left ("99+" past that; "20+" while
    /// more pages are still to come). Nil outside New's own mode.
    private var newBadge: String? {
        guard !feed.unsupported, feed.mode == .new, feed.currentIndex < feed.items.count else { return nil }
        if feed.sections != nil {
            // The lineup knows how many you haven't seen, For you aside.
            let left = feed.unseenLeft
            return left == 0 ? nil : left > 99 ? "99+" : "\(left)"
        }
        let left = feed.items.count - feed.currentIndex
        guard left > 0 else { return nil }
        if left > 99 { return "99+" }
        return feed.atEnd ? "\(left)" : "\(left)+"
    }

    /// The old Home: your saves, for a server without the feed.
    @ViewBuilder
    private func savesPlayer(_ server: URL) -> some View {
        if !library.saves.isEmpty {
            PlayerView(posts: library.saves, server: server, clean: $clean, scrubbing: $scrubbing,
                       jumpTo: $jumpTo, extras: PlayerExtras(toastTop: headerHeight + 6)) { index in
                library.loadMoreIfNeeded(at: index)
                onFirst = index == 0
                if index < library.newAtTop { library.newAtTop = 0 }
            }
        } else {
            nothingToPlay
        }
    }

    // MARK: Top

    /// One row: Gob (Settings), the tabs, Search.
    private var header: some View {
        VStack(spacing: 4) {
            topBar
            if tab == .new && (feed.mode == .sent || feed.mode == .weekly) {
                HStack(spacing: 8) {
                    Button { Task { await feed.setMode(.new) } } label: {
                        Image(systemName: "chevron.left").frame(width: 44, height: 44)
                    }.accessibilityLabel("Back to Home")
                    if feed.mode == .sent {
                        Button { sentText = feed.sentQuery; searchingSent = true } label: {
                            Label(feed.sentQuery.isEmpty ? "Sent to me" : feed.sentQuery, systemImage: "magnifyingglass")
                                .lineLimit(1).frame(minHeight: 44).padding(.trailing, 16)
                        }.accessibilityLabel("Search Sent to me")
                    } else {
                        Text("Weekly highlights · \(min(feed.currentIndex + 1, feed.items.count))/\(feed.items.count)")
                            .padding(.trailing, 16)
                    }
                }.font(Theme.sans(15, .semibold)).foregroundStyle(Theme.ink)
                    .frosted(Capsule(), dim: 0.65).padding(.horizontal, 16)
            }
        }
        .padding(.top, 4)
        .background {
            GeometryReader { box in
                Color.clear.preference(key: HeaderHeight.self, value: box.size.height)
            }
        }
        .onPreferenceChange(HeaderHeight.self) { height in
            if abs(height - headerHeight) > 0.5 { headerHeight = height }
        }
        .padding(.bottom, tab == .new ? 24 : 10)
        .background(
            Group {
                if tab == .new {
                    // The post under it brings its own scrim (240 pt, like the boards).
                    Color.clear
                } else {
                    Theme.bg
                }
            }
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
        )
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            NavigationLink {
                SettingsView(library: library, feed: feed, doing: doing)
            } label: {
                Gob(size: 30)
                    .frame(width: 30, height: 44)
                    .padding(.horizontal, 7)
                    .contentShape(Rectangle())
                    .padding(.horizontal, -7)
            }
            .accessibilityLabel("Settings")
            Spacer(minLength: 0)
            TabPills(tab: $tab, liveDot: live.anyLive, newBadge: newBadge,
                     overMedia: tab == .new && !feed.items.isEmpty) { item in
                // The New tab again: what's in your feed.
                if item == .new && tab == .new && !feed.unsupported {
                    filtering = true
                } else if item == .channels && tab == .channels {
                    // Back from a friend's channel to the list.
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) { channels.openFriend = nil }
                } else {
                    switchTab(item)
                }
            }
                .layoutPriority(1)
            Spacer(minLength: 0)
            if let server = model.server {
                NavigationLink {
                    SearchView(library: library, server: server)
                } label: {
                    BarIcon(name: "magnifyingglass")
                }
                .accessibilityLabel("Search everyone’s saves")
            }
        }
        .padding(.horizontal, 16)
    }

    @ViewBuilder
    private var nothingToPlay: some View {
        VStack(alignment: .leading, spacing: 18) {
            Spacer().frame(height: headerHeight)
            ConnectionPill(host: Links.displayHost(model.server), state: model.connection)
            Text("My saves")
                .font(Theme.serif(40))
                .foregroundStyle(.white)
                .accessibilityAddTraits(.isHeader)
            if !library.loadedOnce {
                HStack { Spacer(); RingSpinner().frame(width: 34, height: 34); Spacer() }
                    .padding(.top, 30)
            } else if let error = library.loadError {
                Text(error)
                    .font(Theme.sans(15))
                    .foregroundStyle(Theme.inkSoft)
                Button("Try again") { Task { await library.reload() } }
                    .buttonStyle(PillButtonStyle(kind: .outline, height: 44, fullWidth: false))
            } else if library.preparing > 0 {
                HStack {
                    Spacer()
                    PreparingCard(compact: true)
                    Spacer()
                }
                .padding(.top, 20)
            } else {
                EmptyShares()
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
    }
}

private struct BarIcon: View {
    let name: String
    var body: some View {
        Image(systemName: name)
            .font(.system(size: 18, weight: .semibold))
            .foregroundStyle(Theme.ink)
            .frame(width: 44, height: 44)
            .frosted(Circle(), dim: 0.45)
    }
}

/// New · Channels · Live.
private struct TabPills: View {
    @Binding var tab: HomeTab
    let liveDot: Bool
    /// Unseen posts left, on New's top-right corner.
    let newBadge: String?
    /// Over a video: a dark see-through plate; on a page, the surface.
    let overMedia: Bool
    let choose: (HomeTab) -> Void

    var body: some View {
        HStack(spacing: 2) {
            ForEach(HomeTab.allCases) { item in
                let on = item == tab
                Button { choose(item) } label: {
                    HStack(spacing: 7) {
                        if item == .live && liveDot {
                            Circle().fill(Theme.live).frame(width: 7, height: 7)
                        }
                        Text(item.title)
                        if item == .new && on { Image(systemName: "chevron.down").font(.system(size: 10, weight: .bold)) }
                    }
                    .font(Theme.sans(15, on ? .heavy : .semibold))
                    .foregroundStyle(on ? Theme.onCream : Theme.ink)
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.horizontal, on ? 12 : 10)
                    .frame(height: 40)
                    .background(Capsule(style: .continuous).fill(on ? Theme.cream : .clear))
                    .contentShape(Capsule(style: .continuous))
                    // Over the corner, so the tab stays sized for its label.
                    .overlay(alignment: .topTrailing) {
                        if item == .new, let newBadge {
                            Text(newBadge)
                                .font(Theme.sans(11, .heavy))
                                .monospacedDigit()
                                .foregroundStyle(.black)
                                .padding(.horizontal, 5)
                                .frame(minWidth: 20, minHeight: 20)
                                .background(Capsule(style: .continuous).fill(Theme.accent))
                                .overlay(Capsule(style: .continuous).strokeBorder(.black, lineWidth: 2))
                                .fixedSize()
                                // The boards' corner: 8 past the right, 9 above the top.
                                .offset(x: 8, y: -9)
                                .allowsHitTesting(false)
                        }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label(for: item))
                .accessibilityHint(item == .new && on ? "Choose what’s in your feed" : "")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(4)
        .background {
            if overMedia {
                Color.clear.frosted(Capsule(style: .continuous), dim: 0.5)
            } else {
                Capsule(style: .continuous).fill(Theme.surface)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Sections")
    }

    private func label(for item: HomeTab) -> String {
        switch item {
        case .new: return newBadge.map { "Home, \($0) not seen yet" } ?? "Home"
        case .live: return liveDot ? "Live, something’s on now" : "Live"
        case .channels: return "Channels"
        }
    }
}

private struct HeaderHeight: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

