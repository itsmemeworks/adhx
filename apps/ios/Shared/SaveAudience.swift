import SwiftUI

/// Both the extension and the in-app player make the same explicit choice.
enum SaveAudience: String, CaseIterable {
    case mine = "Just for me"
    case friend = "One friend"
    case everyone = "Everyone"

    var icon: String {
        switch self {
        case .mine: return "lock"
        case .friend: return "paperplane"
        case .everyone: return "person.2"
        }
    }

    var hint: String {
        switch self {
        case .mine: return "Your save and note stay private."
        case .friend: return "Only this friend gets the post and message. Your save stays private."
        case .everyone: return "Everyone here can see your save and any note you add."
        }
    }
}

struct AudienceChoice: View {
    let selection: SaveAudience
    let people: [SendPerson]?
    let recipient: String?
    let choose: (SaveAudience) -> Void
    let select: (String) -> Void
    var failed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                ForEach(SaveAudience.allCases, id: \.rawValue) { option in
                    let selected = selection == option
                    Button { choose(option) } label: {
                        VStack(spacing: 5) {
                            Image(systemName: option.icon)
                            Text(option.rawValue).font(Theme.sans(13, .bold))
                                .lineLimit(2).minimumScaleFactor(0.9)
                        }
                        .frame(maxWidth: .infinity, minHeight: 54)
                        .foregroundStyle(selected ? Color.black : Theme.ink)
                        .background(selected ? Theme.accent : Theme.raised, in: RoundedRectangle(cornerRadius: 14))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            if selection == .friend {
                if let people {
                    if people.isEmpty {
                        Text("No other members yet. Invite a friend from Settings.")
                            .font(Theme.sans(14)).foregroundStyle(Theme.inkSoft)
                    } else {
                        Menu {
                            ForEach(people) { person in
                                Button { select(person.username) } label: {
                                    if recipient == person.username {
                                        Label("\(person.displayName) · @\(person.username)", systemImage: "checkmark")
                                    } else {
                                        Text("\(person.displayName) · @\(person.username)")
                                    }
                                }
                            }
                        } label: {
                            HStack {
                                Text(recipient.map { "@\($0)" } ?? "Choose a friend")
                                    .font(Theme.sans(16, .semibold)).lineLimit(1)
                                Spacer()
                                Image(systemName: "chevron.up.chevron.down")
                            }
                            .foregroundStyle(Theme.ink)
                            .padding(.horizontal, 14).frame(minHeight: 46)
                            .background(Theme.bg, in: RoundedRectangle(cornerRadius: 14))
                        }
                    }
                } else if !failed {
                    HStack {
                        RingSpinner(size: 18, lineWidth: 2)
                        Text("Finding friends…").font(Theme.sans(14))
                    }
                }
            }
            Text(selection.hint).font(Theme.sans(14))
                .foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
        }
    }
}
