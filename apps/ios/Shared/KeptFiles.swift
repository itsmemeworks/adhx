import Foundation

/// A post's kept files, downloaded from your ADHX (`?download=1`), to save to
/// Photos or to send through the share sheet (WhatsApp, Messages…).
enum KeptFiles {
    struct File {
        let url: URL
        let isVideo: Bool
    }

    /// One operation owns its files until Photos or the share activity finishes.
    /// Separate directories prevent concurrent Save and Share from deleting
    /// each other's copies. Cleanup is safe to call more than once.
    final class Export {
        let files: [File]
        private let directory: URL

        init(files: [File], directory: URL) {
            self.files = files
            self.directory = directory
        }

        func cleanup() { try? FileManager.default.removeItem(at: directory) }
        deinit { cleanup() }
    }

    /// The post's media worth keeping: a video or sound, or every photo of an album.
    static func sources(of post: PhonePost, server: URL) -> [(url: URL, isVideo: Bool)] {
        switch post.kind {
        case "video", "audio":
            guard let url = ADHXClient.resolve(post.media.first?.url, against: server) else { return [] }
            return [(url, true)]
        case "photo":
            return post.media.compactMap { media in
                ADHXClient.resolve(media.url, against: server).map { ($0, false) }
            }
        default:
            return []
        }
    }

    /// Your ADHX is still making its copy (so there's nothing to send yet).
    static func stillKeeping(_ post: PhonePost) async -> Bool {
        guard let client = Store.client(),
              let status = try? await client.status(platform: post.platform, id: post.postId) else { return false }
        return ["waiting", "keeping", "retrying"].contains(status.status)
    }

    /// Download them into temporary files named after the post. Nil when your
    /// ADHX hasn't kept a copy yet (or can't be reached). `progress` hears the
    /// bytes so far and the bytes expected (0 while unknown), across all files.
    static func download(_ post: PhonePost, server: URL, recent: RecentVideo? = nil,
                         progress: (@MainActor (Int64, Int64) -> Void)? = nil) async -> Export? {
        guard let captured = Store.captureConnection(), captured.client.server == server else { return nil }
        let sources = sources(of: post, server: server)
        guard !sources.isEmpty, !Task.isCancelled else { return nil }
        // Revalidation of a completed file already checks conversion, existence
        // and current visibility. Skip the status round-trip on that path.
        let candidate = recent != nil && post.kind == "video" && sources.count == 1
        if !candidate, await stillKeeping(post) { return nil }
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("adhx-export-\(UUID().uuidString)", isDirectory: true)
        guard (try? FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )) != nil else { return nil }
        var completed = false
        defer { if !completed { try? FileManager.default.removeItem(at: directory) } }
        var files: [File] = []
        var done: Int64 = 0
        for (index, source) in sources.enumerated() {
            guard !Task.isCancelled else { return nil }
            guard var comps = URLComponents(url: source.url, resolvingAgainstBaseURL: false) else { return nil }
            comps.queryItems = (comps.queryItems ?? []) + [URLQueryItem(name: "download", value: "1")]
            let before = done
            guard captured.isCurrent, let from = comps.url else { return nil }
            let key = candidate ? RecentVideo.Key(connection: captured.id, post: post.key, url: from,
                                                  server: server, isPrivate: post.isPrivate) : nil
            var request = MediaAccess.request(from, server: server, key: captured.client.key)
            var validator: String?
            if let key, let recent { validator = await recent.validator(for: key) }
            if let validator { request.setValue(validator, forHTTPHeaderField: "If-None-Match") }
            else if candidate, await stillKeeping(post) { return nil }

            let file = directory.appendingPathComponent("part")
            let transfer = await FileTransfer()
            let update: (@MainActor (Int64, Int64) -> Void)? = progress.map { report in
                { got, expected in report(before + got, sources.count == 1 ? expected : 0) }
            }
            guard captured.isCurrent,
                  var http = try? await transfer.run(request, to: file, progress: update),
                  !Task.isCancelled, captured.isCurrent else { return nil }
            var restored = false
            if http.statusCode == 304, let key, let recent, let validator {
                restored = await recent.restore(file, for: key, requested: validator, response: http)
                if !restored {
                    // The entry may have expired while the request was in flight.
                    request.setValue(nil, forHTTPHeaderField: "If-None-Match")
                    guard captured.isCurrent, let fresh = try? await transfer.run(request, to: file, progress: update)
                    else { return nil }
                    http = fresh
                }
            }
            guard !Task.isCancelled, captured.isCurrent, restored || http.statusCode == 200,
                  let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0 else {
                if validator != nil { await recent?.clear() }
                return nil
            }
            if !restored {
                let bytes = TransferProgress.expected(http.expectedContentLength, response: http)
                guard bytes <= 0 || bytes == Int64(size) else { return nil }
                if let key, let recent { await recent.remember(file, for: key, response: http) }
            }
            guard !Task.isCancelled, captured.isCurrent else { return nil }
            done += Int64(size)
            if let progress { await progress(done, index == sources.count - 1 ? done : 0) }
            let suggested = (http.suggestedFilename as NSString?)?.pathExtension.lowercased() ?? ""
            let ext = restored ? "mp4" : suggested.isEmpty ? (source.isVideo ? "mp4" : "jpg") : suggested
            let suffix = sources.count > 1 ? "-\(index + 1)" : ""
            let stem = String("\(post.platform)-\(post.postId)".map {
                $0.isLetter || $0.isNumber || "._-".contains($0) ? $0 : "_"
            }.prefix(120))
            let named = directory
                .appendingPathComponent("\(stem)\(suffix)")
                .appendingPathExtension(ext)
            guard (try? FileManager.default.moveItem(at: file, to: named)) != nil else { return nil }
            files.append(File(url: named, isVideo: source.isVideo))
        }
        completed = true
        return Export(files: files, directory: directory)
    }
}
