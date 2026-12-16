import SwiftUI
import UIKit

/// Pictures from your ADHX that need the phone key: members' faces
/// (`/api/files/avatar/<hash>` answers members only, since a face names
/// someone). The key goes only to your own server; a picture anywhere else
/// is fetched plainly. Kept in memory: a face's address changes with each
/// new picture, so a cached one never goes stale.
@MainActor
final class AuthImageLoader {
    static let shared = AuthImageLoader()

    private let cache: NSCache<NSURL, UIImage> = {
        let cache = NSCache<NSURL, UIImage>()
        cache.countLimit = 180
        cache.totalCostLimit = 40 * 1024 * 1024
        return cache
    }()
    private var running: [URL: Task<UIImage?, Never>] = [:]

    private var generation = UUID()

    func cached(_ url: URL) -> UIImage? {
        cache.object(forKey: url as NSURL)
    }

    /// The picture, from memory or the server (one request per address at a time).
    func image(for url: URL) async -> UIImage? {
        if let hit = cached(url) { return hit }
        if let inFlight = running[url] { return await inFlight.value }
        let epoch = generation
        let task = Task.detached(priority: .utility) { await AuthImageLoader.fetch(url) }
        running[url] = task
        let image = await task.value
        guard epoch == generation else { return nil }
        running[url] = nil
        if let image {
            let cost = image.cgImage.map { $0.bytesPerRow * $0.height } ?? 1
            cache.setObject(image, forKey: url as NSURL, cost: cost)
        }
        return image
    }

    /// Forget everything (a different phone key or server).
    func clear() {
        generation = UUID()
        for task in running.values { task.cancel() }
        running.removeAll()
        cache.removeAllObjects()
    }

    private nonisolated static func fetch(_ url: URL) async -> UIImage? {
        let client = Store.client()
        var request = MediaAccess.request(url, server: client?.server, key: client?.key)
        request.setValue("image/*", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await MediaAccess.session.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let image = UIImage(data: data) else { return nil }
        return image.preparingForDisplay() ?? image
    }
}

/// A picture that fills its box, loaded with the phone key (see
/// `AuthImageLoader`), showing `placeholder` until it arrives or when it can't.
struct AuthImage<Placeholder: View>: View {
    let url: URL?
    @ViewBuilder var placeholder: () -> Placeholder
    @State private var loaded: UIImage?
    @State private var loadedFor: URL?

    var body: some View {
        // A cached picture shows on the first frame, without a flash of the placeholder.
        let image = loadedFor == url ? loaded : url.flatMap { AuthImageLoader.shared.cached($0) }
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                placeholder()
            }
        }
        .task(id: url) {
            guard let url else {
                loaded = nil
                loadedFor = nil
                return
            }
            let image = await AuthImageLoader.shared.image(for: url)
            guard !Task.isCancelled else { return }
            loaded = image
            loadedFor = url
        }
    }
}

/// Poster and full-screen images use the same memory and credentials as faces.
struct MediaImage<Content: View>: View {
    let url: URL?
    @ViewBuilder var content: (AsyncImagePhase) -> Content
    @State private var phase: AsyncImagePhase = .empty
    @State private var forURL: URL?

    var body: some View {
        content(forURL == url ? phase : .empty)
            .task(id: url) {
                forURL = url
                phase = .empty
                guard let url else { return }
                let image = await AuthImageLoader.shared.image(for: url)
                guard !Task.isCancelled else { return }
                if let image { phase = .success(Image(uiImage: image)) }
                else { phase = .failure(URLError(.cannotDecodeContentData)) }
            }
    }
}
