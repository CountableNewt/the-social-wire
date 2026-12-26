import SwiftUI

struct NotificationGroupRow: View {
    @Environment(\.socialTerms) private var terms
    let group: NotificationsModel.NotificationGroup
    let postPreview: NotificationsModel.PostPreview?

    let onOpen: () -> Void
    let onShowActors: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button(action: onShowActors) {
                HStack(alignment: .center, spacing: 8) {
                    HStack(spacing: -8) {
                        ForEach(group.authors.prefix(2), id: \.did) { author in
                            AsyncImage(url: author.avatar) { image in
                                image.resizable().scaledToFill()
                            } placeholder: {
                                Image(systemName: "person.crop.circle.fill").resizable()
                            }
                            .frame(width: 30, height: 30)
                            .clipShape(.circle)
                            .overlay { Circle().stroke(.background, lineWidth: 2) }
                        }
                    }
                    actorSummaryText
                        .font(.headline).foregroundStyle(.primary)
                        .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.down").font(.caption)
                    if !group.isRead {
                        Circle().fill(.tint).frame(width: 7, height: 7)
                            .accessibilityLabel("Unread")
                    }
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Show People: \(actorSummary)")

            Button(action: onOpen) {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: symbol).foregroundStyle(symbolColor)
                        Text(message).foregroundStyle(.secondary)
                        Spacer(minLength: 0)
                        Text(group.latest.indexedAt, style: .relative)
                            .font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                    }
                    .font(.subheadline)
                    if let text = group.latest.record.text, !text.isEmpty {
                        Text(text).foregroundStyle(.primary).lineLimit(3)
                    }
                    if let postPreview {
                        HStack(alignment: .top, spacing: 8) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(postPreview.author.displayName ?? postPreview.author.handle)
                                    .font(.caption.weight(.semibold)).lineLimit(1)
                                if !postPreview.text.isEmpty {
                                    Text(postPreview.text).font(.subheadline).lineLimit(3)
                                }
                                if let external = postPreview.externalEmbed {
                                    Text(external.title).font(.caption).lineLimit(1)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            if let image = postPreview.images.first {
                                AsyncImage(url: image.thumbnailURL) { loaded in
                                    loaded.resizable().scaledToFill()
                                } placeholder: { Color.secondary.opacity(0.12) }
                                .frame(width: 64, height: 64)
                                .clipShape(.rect(cornerRadius: 6))
                                .accessibilityLabel(image.altText.isEmpty ? "\(terms.post.rawValue) Image" : image.altText)
                            }
                        }
                        .foregroundStyle(.primary)
                        .padding(10)
                        .background(.fill.quaternary, in: .rect(cornerRadius: 10))
                        .padding(.horizontal, 8)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 4)
    }

    /// The summary with each named actor's pronouns in muted text after their name.
    private var actorSummaryText: Text {
        let named = group.authors.prefix(2).map(nameText)
        guard let first = named.first else { return Text(verbatim: "") }
        let summary = named.count < 2 ? first : Text("\(first) and \(named[1])")
        guard group.authors.count > 2 else { return summary }
        return Text("\(summary) + \(group.authors.count - 2)")
    }

    private func nameText(_ author: NotificationsModel.NotificationItem.Author) -> Text {
        let name = Text(verbatim: author.displayName ?? author.handle)
        guard let pronouns = ProfilePronouns.display(author.pronouns) else { return name }
        return Text("\(name) \(Text(verbatim: pronouns).font(.caption).foregroundStyle(.secondary))")
    }

    private var actorSummary: String {
        let names = group.authors.prefix(2).map { $0.displayName ?? $0.handle }
        guard group.authors.count > 2 else { return names.formatted() }
        return "\(names.formatted()) + \(group.authors.count - 2)"
    }

    private var message: LocalizedStringResource {
        switch group.latest.reason {
        case "like", "like-via-repost": "liked your \(terms.post.rawValue.lowercased())"
        case "repost", "repost-via-repost": "reposted your \(terms.post.rawValue.lowercased())"
        case "follow": "followed you"
        case "mention": "mentioned you"
        case "reply": "replied to you"
        case "quote": "quoted your \(terms.post.rawValue.lowercased())"
        case "verified": "verified your account"
        case "unverified": "removed your verification"
        case "starterpack-joined": "joined through your starter pack"
        case "subscribed-post": "posted to an account you subscribed to"
        case "contact-match": "is in your contacts"
        default: "interacted with you"
        }
    }

    private var symbol: String {
        switch group.latest.reason {
        case "like", "like-via-repost": "heart.fill"
        case "repost", "repost-via-repost": "arrow.2.squarepath"
        case "follow", "contact-match": "person.badge.plus"
        case "mention": "at"
        case "reply": "bubble.left.fill"
        case "quote": "quote.bubble.fill"
        case "verified", "unverified": "checkmark.seal.fill"
        case "starterpack-joined": "person.3.fill"
        case "subscribed-post": "bell.fill"
        default: "bell.fill"
        }
    }

    private var symbolColor: Color {
        switch group.latest.reason {
        case "like", "like-via-repost": .pink
        case "repost", "repost-via-repost", "quote": .green
        case "follow": .indigo
        case "contact-match", "verified": .blue
        case "mention", "reply": .accentColor
        case "unverified": .secondary
        default: .orange
        }
    }
}
