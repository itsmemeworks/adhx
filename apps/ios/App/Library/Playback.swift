import AVFoundation
import AVKit
import Network
import SwiftUI
import UIKit

/// One player for the whole pager: it moves to whichever post is on screen,
/// loops it, and plays with sound when you've turned sound on (remembered for
/// every video until you turn it off). Files stream from your ADHX (`/api/files/…`).
@MainActor
final class Playback: ObservableObject {
    let player = AVPlayer()
    @Published private(set) var muted = true {
        didSet { player.isMuted = muted }
    }
    /// Fit the video whole at its own shape, instead of filling the screen.
    @Published private(set) var fitVideo = Prefs.fitVideo
    /// Sound or fit changed somewhere (another player, Settings): follow it.
    static let choicesChanged = Notification.Name("adhx.playback.choicesChanged")
    private var choicesWatch: NSObjectProtocol?
    private var session: PlaybackSession?
    private var upcomingAsset: AVURLAsset?
    private var preparation: Task<Void, Never>?
    private let network = NWPathMonitor()
    @Published private(set) var paused = false
    @Published private(set) var ready = false
    /// Retry keeps the post's identity but starts a new loading deadline.
    @Published private(set) var loadAttempt = UUID()
    /// Why it can't play, in the server's words when it gave any.
    @Published private(set) var problem: String?
    /// What kind of can't-play it is (board 14.8 / 14.9).
    @Published private(set) var trouble: Trouble?

    enum Trouble: Equatable {
        /// Gone from the network before your ADHX kept a copy (404 / 410).
        case gone
        /// The connection or the server didn't answer: Try again or Skip.
        case cantLoad
    }
    @Published private(set) var currentURL: URL?
    /// On: the video loops. Off (the default): the next save plays when it ends.
    /// Switched on after a video has run out (the last post), it plays again.
    @Published var repeatOne = false {
        didSet { if repeatOne, finishedPost != nil { replay() } }
    }
    /// Observe the post identity so the current pager decides when to advance.
    @Published private(set) var finishedPost: String?
    /// Where it is and how long it is, in seconds (0 until known).
    @Published private(set) var time: Double = 0
    @Published private(set) var duration: Double = 0
    /// Where you're dragging the line to, in seconds (nil when not dragging).
    @Published var scrubTime: Double?
    /// The post on screen (`platform:id`), for picking up where you left off.
    private let resumes = ResumeStore()
    private var postKey: String?
    /// Plays, finishes and seconds watched, on their way to your ADHX.
    private let watch = WatchCounts.shared
    /// A long post you left part-way: it waits, paused, for Resume or Start over.
    @Published private(set) var resumeOffer: ResumeStore.Spot?
    private var timeWatch: Any?

    /// The phone's own small window (picture-in-picture): from the button, or
    /// by itself when you leave the app while a video plays.
    @Published private(set) var pipPossible = false
    /// False where the phone has no small window (and in the Simulator).
    let pipSupported = AVPictureInPictureController.isPictureInPictureSupported()
    @Published private(set) var inPip = false
    private var pip: AVPictureInPictureController?
    private var pipWatches: [NSKeyValueObservation] = []
    private let pipDelegate = PipDelegate()

    private var statusWatch: NSKeyValueObservation?
    private var endWatch: NSObjectProtocol?
    private var stallWatch: NSObjectProtocol?

    init() {
        network.pathUpdateHandler = { [weak self] path in
            if path.status != .satisfied || path.isConstrained || path.isExpensive {
                Task { @MainActor in self?.cancelPreparation() }
            }
        }
        network.start(queue: DispatchQueue(label: "adhx.player.network"))
        // Settings → "Sound on by default", or the last sound button you pressed.
        muted = !Prefs.soundOn
        player.isMuted = muted
        choicesWatch = NotificationCenter.default.addObserver(
            forName: Self.choicesChanged, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                if self.muted == Prefs.soundOn { self.muted = !Prefs.soundOn }
                if self.fitVideo != Prefs.fitVideo { self.fitVideo = Prefs.fitVideo }
            }
        }
        session = PlaybackSession(connection: Store.connectionId) { [weak self] in
            guard let self else { return }
            self.pip?.stopPictureInPicture()
            self.player.pause()
            self.player.currentItem?.cancelPendingSeeks()
            self.player.currentItem?.asset.cancelLoading()
            self.cancelPreparation()
            self.show(nil)
        }
        player.automaticallyWaitsToMinimizeStalling = true
        // Sound plays with the ring/silent switch off, like other video apps.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        timeWatch = player.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main
        ) { [weak self] now in
            Task { @MainActor in
                guard let self else { return }
                self.time = now.seconds.isFinite ? now.seconds : 0
                if let length = self.player.currentItem?.duration.seconds, length.isFinite {
                    self.duration = length
                }
                if self.postKey != nil, self.currentURL != nil {
                    self.watch.sample(self.time, duration: self.duration)
                }
            }
        }
    }

    /// Sound on or off for this video and every one after it, until changed.
    func setSound(_ on: Bool) {
        Prefs.soundOn = on
        muted = !on
        NotificationCenter.default.post(name: Self.choicesChanged, object: nil)
    }

    /// Fill the screen, or fit the video whole; remembered.
    func setFitVideo(_ fit: Bool) {
        Prefs.fitVideo = fit
        fitVideo = fit
        NotificationCenter.default.post(name: Self.choicesChanged, object: nil)
    }

    /// The on-screen video's layer, for the small window to take over.
    func attach(_ layer: AVPlayerLayer) {
        guard AVPictureInPictureController.isPictureInPictureSupported(),
              pip?.playerLayer !== layer,
              let controller = AVPictureInPictureController(playerLayer: layer) else { return }
        controller.canStartPictureInPictureAutomaticallyFromInline = true
        controller.delegate = pipDelegate
        pipWatches = [
            controller.observe(\.isPictureInPicturePossible, options: [.initial, .new]) { [weak self] c, _ in
                Task { @MainActor in self?.pipPossible = c.isPictureInPicturePossible }
            },
            controller.observe(\.isPictureInPictureActive, options: [.new]) { [weak self] c, _ in
                Task { @MainActor in self?.inPip = c.isPictureInPictureActive }
            },
        ]
        pip = controller
    }

    func startSmallWindow() {
        pip?.startPictureInPicture()
    }

    /// Leaving the app: a playing video carries on in the small window.
    var keepsPlayingOutside: Bool { inPip || (pipPossible && !paused && currentURL != nil) }

    func seek(to seconds: Double) {
        finishedPost = nil
        player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600),
                    toleranceBefore: .zero, toleranceAfter: .zero)
        time = seconds
    }

    deinit {
        preparation?.cancel()
        upcomingAsset?.cancelLoading()
        network.cancel()
        if let timeWatch { player.removeTimeObserver(timeWatch) }
        for observer in [choicesWatch, endWatch, stallWatch].compactMap({ $0 }) {
            NotificationCenter.default.removeObserver(observer)
        }
    }

    private func asset(for url: URL) -> AVURLAsset {
        if let client = Store.client(), let key = client.key,
           let cookie = MediaAccess.playbackCookie(for: url, server: client.server, key: key) {
            return AVURLAsset(url: url, options: [AVURLAssetHTTPCookiesKey: [cookie]])
        }
        return AVURLAsset(url: url)
    }

    private func cancelPreparation() {
        preparation?.cancel()
        preparation = nil
        upcomingAsset?.cancelLoading()
        upcomingAsset = nil
    }

    /// Ask AVFoundation for metadata only, after the current item is ready.
    /// Promote that same asset on a swipe without creating a second player.
    func prepareNext(_ url: URL?) {
        guard upcomingAsset?.url != url else { return }
        cancelPreparation()
        let path = network.currentPath
        guard ready, !paused, session?.active == true, let url, url != currentURL,
              let server = Store.server, MediaAccess.sameOrigin(url, server),
              path.status == .satisfied, !path.isExpensive, !path.isConstrained,
              !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
        let next = asset(for: url)
        upcomingAsset = next
        preparation = Task { [weak self] in
            do {
                try await Task.sleep(nanoseconds: 220_000_000)
                guard !Task.isCancelled else { return }
                if try await next.load(.isPlayable) { return }
            } catch {}
            if self?.upcomingAsset === next { self?.cancelPreparation() }
        }
    }

    /// Play this file, or stop when nothing on screen plays. `key` is the
    /// post's, so a long one you left part-way offers to pick up there.
    func show(_ url: URL?, key: String? = nil, autoplay: Bool = true) {
        guard url == nil || session?.active == true else { return }
        guard url != currentURL || (url != nil && key != postKey) else {
            if autoplay, url != nil, !paused, resumeOffer == nil { player.play() }
            return
        }
        leaveCurrent()
        loadAttempt = UUID()
        postKey = url == nil ? nil : key
        watch.begin(postKey)
        resumeOffer = postKey.flatMap(resumes.spot(for:))
        currentURL = url
        finishedPost = nil
        problem = nil
        trouble = nil
        ready = false
        paused = false
        time = 0
        duration = 0
        statusWatch = nil
        if let endWatch { NotificationCenter.default.removeObserver(endWatch) }
        if let stallWatch { NotificationCenter.default.removeObserver(stallWatch) }
        guard let url else {
            player.replaceCurrentItem(with: nil)
            return
        }
        let active: AVURLAsset
        if let next = upcomingAsset, next.url == url {
            active = next
            upcomingAsset = nil
            preparation = nil
        } else {
            cancelPreparation()
            active = asset(for: url)
        }
        let item = AVPlayerItem(asset: active)
        item.preferredForwardBufferDuration = 4
        statusWatch = item.observe(\.status) { [weak self] item, _ in
            Task { @MainActor in self?.itemChanged(item, url: url) }
        }
        endWatch = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
        ) { [weak self, weak item] _ in
            Task { @MainActor in
                guard let self, let item, self.player.currentItem === item else { return }
                self.watch.ended()
                // Watched to the end: nothing to pick up next time.
                if let key = self.postKey { self.resumes.forget(key) }
                if self.repeatOne {
                    self.replay()
                } else {
                    self.finishedPost = self.postKey
                }
            }
        }
        player.replaceCurrentItem(with: item)
        if !autoplay || resumeOffer != nil {
            // Returning from another player or waiting for Resume or Start over.
            paused = true
            player.pause()
        } else {
            player.play()
        }
    }

    /// Resume from where you left off.
    func acceptResume() {
        guard let spot = resumeOffer else { return }
        resumeOffer = nil
        // Picking up part-way isn't a new play.
        watch.begin(postKey, at: spot.seconds)
        seek(to: spot.seconds)
        paused = false
        player.play()
    }

    /// Start over from the top, forgetting where you were.
    func startOver() {
        guard resumeOffer != nil else { return }
        resumeOffer = nil
        if let key = postKey { resumes.forget(key) }
        watch.begin(postKey)
        seek(to: 0)
        paused = false
        player.play()
    }

    /// Remember where you are in the post on screen (leaving it, or the app).
    private func leaveCurrent() {
        guard let key = postKey, resumeOffer == nil, currentURL != nil, duration > 0 else { return }
        resumes.leave(key, at: time, of: duration)
    }

    /// Load the same file again (its copy has just been kept, or Try again),
    /// carrying on from the same point.
    func retry() {
        let url = currentURL
        let key = postKey
        let at = time
        let offer = resumeOffer
        currentURL = nil
        postKey = nil
        resumeOffer = nil
        show(url)
        postKey = key
        // The same post again, carrying on: a new play only if it never got going.
        watch.begin(url == nil ? nil : key, at: offer == nil && at > 1 ? at : nil)
        if let offer {
            // Still asking "Pick up where you left off?": keep asking.
            resumeOffer = offer
            paused = true
            player.pause()
        } else if at > 1 {
            seek(to: at)
        }
    }

    func togglePause() {
        guard currentURL != nil, resumeOffer == nil else { return }
        if finishedPost != nil { return replay() }
        paused.toggle()
        if paused { player.pause() } else { player.play() }
    }

    /// From the top again.
    private func replay() {
        finishedPost = nil
        paused = false
        player.seek(to: .zero)
        player.play()
    }

    /// Leaving the player (or the app going to the background).
    func stop() {
        cancelPreparation()
        leaveCurrent()
        player.pause()
        paused = true
    }

    func resume() {
        guard currentURL != nil, resumeOffer == nil else { return }
        paused = false
        player.play()
    }

    private func itemChanged(_ item: AVPlayerItem, url: URL) {
        guard url == currentURL, player.currentItem === item else { return }
        switch item.status {
        case .readyToPlay:
            ready = true
            if trouble == .cantLoad {
                problem = nil
                trouble = nil
            }
        case .failed:
            problem = "This video couldn’t load."
            trouble = .cantLoad
            let attempt = loadAttempt
            Task { await explain(url, attempt: attempt) }
        default:
            break
        }
    }

    /// A video that can't play says why (404/410 with `{ reason }`), like the web player.
    /// 404 or 410 is gone (with the server's words when it says why);
    /// anything else, or no answer, is the connection.
    private func explain(_ url: URL, attempt: UUID) async {
        let client = Store.client()
        var request = MediaAccess.request(url, server: client?.server, key: client?.key)
        request.timeoutInterval = 10
        request.setValue("bytes=0-1", forHTTPHeaderField: "Range")
        guard let (data, response) = try? await MediaAccess.session.data(for: request),
              let http = response as? HTTPURLResponse, [404, 410].contains(http.statusCode),
              url == currentURL, attempt == loadAttempt, trouble == .cantLoad
        else { return }
        trouble = .gone
        let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        problem = body?["reason"] as? String
    }

    /// Nothing came after a long wait (and it isn't still being kept): say so
    /// rather than spin.
    func gaveUpWaiting() {
        guard currentURL != nil, !ready, trouble == nil else { return }
        problem = "This video couldn’t load."
        trouble = .cantLoad
    }
}

/// The player's picture, for the post on screen.
struct PlayerLayerView: UIViewRepresentable {
    let player: AVPlayer
    var fill = false
    /// Called with the layer once it's made (the small window needs it).
    var onLayer: (AVPlayerLayer) -> Void = { _ in }

    func makeUIView(context: Context) -> LayerHost {
        let view = LayerHost()
        view.playerLayer.player = player
        view.playerLayer.videoGravity = fill ? .resizeAspectFill : .resizeAspect
        view.backgroundColor = .clear
        let layer = view.playerLayer
        DispatchQueue.main.async { onLayer(layer) }
        return view
    }

    func updateUIView(_ view: LayerHost, context: Context) {
        if view.playerLayer.player !== player { view.playerLayer.player = player }
        let gravity: AVLayerVideoGravity = fill ? .resizeAspectFill : .resizeAspect
        if view.playerLayer.videoGravity != gravity { view.playerLayer.videoGravity = gravity }
    }

    final class LayerHost: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
        var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
    }
}

/// Coming back from the small window lands on the same video.
private final class PipDelegate: NSObject, AVPictureInPictureControllerDelegate {
    func pictureInPictureController(
        _ controller: AVPictureInPictureController,
        restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completion: @escaping (Bool) -> Void
    ) {
        completion(true)
    }
}
