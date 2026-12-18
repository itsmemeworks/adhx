import Foundation

@main
struct VideoTransferTests {
    @MainActor
    static func main() async throws {
        var reports: [[Int64]] = []
        let record: TransferProgress.Report = { reports.append([$0, $1]) }
        TransferProgress.reporter(record, before: 0, single: true)?(100, 300)
        TransferProgress.reporter(record, before: 180, single: false)?(12, 45)
        precondition(reports == [[100, 300], [192, 0]])
        precondition(TransferProgress.reporter(nil, before: 0, single: true) == nil)

        let server = URL(string: "https://friends.example")!
        let file = server.appendingPathComponent("api/files/x/one/video-1")
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let restored = temp.appendingPathExtension("mp4")
        defer {
            try? FileManager.default.removeItem(at: temp)
            try? FileManager.default.removeItem(at: restored)
        }
        let data = Data("video".utf8)
        try data.write(to: temp)
        let tag = "\"tag\""
        func response(_ status: Int, _ validator: String = "\"tag\"", cache: String = "private, must-revalidate",
                      bytes: String = "5") -> HTTPURLResponse {
            HTTPURLResponse(url: file, statusCode: status, httpVersion: nil, headerFields: [
                "Cache-Control": cache, "Content-Type": "video/mp4", "ETag": validator, "X-ADHX-File-Bytes": bytes
            ])!
        }
        precondition(TransferProgress.expected(-1, response: response(200)) == 5)
        precondition(TransferProgress.expected(15, response: response(200)) == 15)
        precondition(TransferProgress.expected(-1, response: response(206)) == 0)
        precondition(TransferProgress.expected(-1, response: response(200, bytes: "-1")) == 0)
        precondition(TransferProgress.expected(-1, response: nil) == 0)
        precondition(TransferProgress.fraction(received: 100, expected: 0) == nil)
        precondition(TransferProgress.fraction(received: 5, expected: 10) == 0.5)

        let cache = RecentVideo()
        func key(_ name: String = "a", post: String = "one", url: URL? = nil, locked: Bool = false) -> RecentVideo.Key? {
            RecentVideo.Key(connection: name, post: post, url: url ?? file, server: server, isPrivate: locked)
        }
        precondition(key(locked: true) == nil)
        precondition(key(url: URL(string: file.absoluteString + "?k=private")) == nil)
        precondition(key(url: URL(string: "https://different.example/api/files/x/one")) == nil)
        let valid = key()!
        await cache.remember(temp, for: valid, response: response(200))
        let validator = await cache.validator(for: valid)
        precondition(validator == tag)
        for other in [key("b")!, key(post: "two")!] {
            let mismatched = await cache.validator(for: other)
            precondition(mismatched == nil)
        }
        for rejected in [response(403), response(404), response(200), response(304, "\"changed\""),
                         response(304, cache: "private, no-store")] {
            let unsafe = await cache.restore(restored, for: valid, requested: tag, response: rejected)
            precondition(!unsafe && !FileManager.default.fileExists(atPath: restored.path))
        }
        try FileManager.default.removeItem(at: temp)
        let success = await cache.restore(restored, for: valid, requested: tag, response: response(304))
        let bytes = try Data(contentsOf: restored)
        precondition(success && bytes == data)
        await cache.remember(restored, for: valid, response: response(200, cache: "private, no-store"))
        let forbidden = await cache.validator(for: valid)
        precondition(forbidden == nil)
        let expired = RecentVideo(lifetime: .zero)
        await expired.remember(restored, for: valid, response: response(200))
        let stale = await expired.validator(for: valid)
        precondition(stale == nil)
        print("Transfer progress, byte reuse, visibility, expiry, account and media bounds passed")
    }
}
