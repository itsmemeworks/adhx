@main
struct DoingScopeTests {
    static func main() {
        precondition(DoingScope([]) == .none)
        let home = DoingScope(["player"])
        precondition(home == .summary && home.interval(moving: 0, failed: false) == 30_000_000_000)
        precondition(home.interval(moving: 1, failed: false) == 5_000_000_000)
        let details = DoingScope(["player", "sheet"])
        precondition(details == .details && DoingScope(["list"]) == .details)
        precondition(details.interval(moving: 2, failed: true) == 30_000_000_000)
        print("Processing subscription scope, idle, busy and failure intervals passed")
    }
}
