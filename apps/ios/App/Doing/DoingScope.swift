/// One subscription for any number of visible processing views.
enum DoingScope {
    case none, summary, details

    init(_ watchers: Set<String>) {
        if watchers.isEmpty { self = .none }
        else if watchers == ["player"] { self = .summary }
        else { self = .details }
    }

    func interval(moving: Int, failed: Bool) -> UInt64 {
        if failed || (self == .summary && moving == 0) { return 30_000_000_000 }
        return 5_000_000_000
    }
}
