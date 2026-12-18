import Foundation

enum TransferProgress {
    typealias Report = @MainActor (Int64, Int64) -> Void

    /// Attribute file bytes to the whole transfer. Until the final file,
    /// an album's total is unknown. Keep the actor explicit for Xcode 16.
    static func reporter(_ progress: Report?, before: Int64, single: Bool) -> Report? {
        guard let progress else { return nil }
        return { @MainActor got, expected in
            progress(before + got, single ? expected : 0)
        }
    }

    /// The full-file hint survives chunked transport. Never extrapolate an
    /// album size or allocate memory based on a server-provided total.
    static func expected(_ length: Int64, response: HTTPURLResponse?) -> Int64 {
        if length > 0 { return length }
        guard let response, response.statusCode == 200,
              let hint = response.value(forHTTPHeaderField: "X-ADHX-File-Bytes"),
              let bytes = Int64(hint), bytes > 0 else { return 0 }
        return bytes
    }

    static func fraction(received: Int64, expected: Int64) -> Double? {
        guard expected > 0 else { return nil }
        return min(max(0, Double(received) / Double(expected)), 1)
    }
}

/// At most one completed video in the foreground app. No cache directory
/// or credentials. A hit always requires *another* authorised HTTP response.
actor RecentVideo {
    struct Key: Equatable {
        let connection: String
        let post: String
        let url: URL

        init?(connection: String, post: String, url: URL, server: URL, isPrivate: Bool) {
            guard !isPrivate, MediaAccess.sameOrigin(server, url),
                  url.standardized.path.hasPrefix((server.path == "/" ? "" : server.path) + "/api/files/"),
                  let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
                  parts.queryItems?.allSatisfy({ ["v", "a", "download"].contains($0.name) }) != false else { return nil }
            self.connection = connection
            self.post = post
            self.url = url
        }
    }

    static let shared = RecentVideo()
    static let maxBytes = 48 * 1024 * 1024
    private let lifetime: Duration
    private var expiry: Task<Void, Never>?
    private var entry: (key: Key, tag: String, data: Data, until: ContinuousClock.Instant)?

    init(lifetime: Duration = .seconds(90)) { self.lifetime = lifetime }

    func clear() {
        expiry?.cancel()
        expiry = nil
        entry = nil
    }

    func validator(for key: Key) -> String? {
        guard let entry, entry.key == key, entry.until > .now else { return nil }
        return entry.tag
    }

    private func tag(_ response: HTTPURLResponse, for key: Key) -> String? {
        guard response.url == key.url,
              let cache = response.value(forHTTPHeaderField: "Cache-Control")?.lowercased(),
              !cache.contains("no-store"), cache.contains("must-revalidate"),
              let tag = response.value(forHTTPHeaderField: "ETag"), tag.count <= 160,
              tag.hasPrefix("\""), tag.hasSuffix("\"") else { return nil }
        return tag
    }

    func remember(_ url: URL, for key: Key, response: HTTPURLResponse) {
        clear()
        guard !Task.isCancelled, response.statusCode == 200, response.mimeType == "video/mp4",
              let tag = tag(response, for: key),
              let count = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              (1...Self.maxBytes).contains(count),
              let data = try? Data(contentsOf: url, options: .mappedIfSafe), data.count == count else { return }
        entry = (key, tag, data, .now.advanced(by: lifetime))
        let delay = lifetime
        expiry = Task { [weak self] in
            do { try await Task.sleep(for: delay) } catch { return }
            guard !Task.isCancelled else { return }
            await self?.clear()
        }
    }

    func restore(_ url: URL, for key: Key, requested: String, response: HTTPURLResponse) -> Bool {
        guard !Task.isCancelled, response.statusCode == 304, let entry, entry.key == key,
              entry.until > .now, requested == entry.tag, tag(response, for: key) == requested else { return false }
        do {
            try entry.data.write(to: url, options: .atomic)
            return true
        } catch { return false }
    }
}

/// Start observing before resume. With async download(for:) a per-task
/// didCreateTask callback is not guaranteed on all iOS versions.
@MainActor
final class FileTransfer {
    private var task: URLSessionDownloadTask?
    private var timer: Timer?

    func run(_ request: URLRequest, to file: URL,
             progress: (@MainActor (Int64, Int64) -> Void)?) async throws -> HTTPURLResponse {
        defer {
            timer?.invalidate()
            timer = nil
            task = nil
        }
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            return try await withCheckedThrowingContinuation { continuation in
                let transfer = MediaAccess.session.downloadTask(with: request) { url, response, error in
                    do {
                        if let error { throw error }
                        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
                        if http.statusCode == 200 {
                            guard let url else { throw URLError(.zeroByteResource) }
                            try FileManager.default.moveItem(at: url, to: file)
                        }
                        continuation.resume(returning: http)
                    } catch { continuation.resume(throwing: error) }
                }
                task = transfer
                if let progress {
                    let timer = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in
                        Task { @MainActor in
                            guard let task = self?.task else { return }
                            let expected = TransferProgress.expected(task.countOfBytesExpectedToReceive,
                                                                     response: task.response as? HTTPURLResponse)
                            progress(max(0, task.countOfBytesReceived), expected)
                        }
                    }
                    self.timer = timer
                    RunLoop.main.add(timer, forMode: .common)
                }
                transfer.resume()
            }
        } onCancel: {
            Task { @MainActor in self.task?.cancel() }
        }
    }
}
