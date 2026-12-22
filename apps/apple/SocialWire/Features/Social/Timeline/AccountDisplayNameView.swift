import Feeds
import SwiftData
import SwiftUI

struct AccountDisplayNameView: View {
    private static let jerryDID = "did:plc:vc7f4oafdgxsihk4cry2xpze"

    let author: TimelineAuthor

    @Environment(AppServices.self) private var services
    @Query private var settings: [AppSettings]
    @State private var remoteIssuer: String?

    var body: some View {
        HStack(spacing: 3) {
            Text(author.displayName ?? author.handle)
                .lineLimit(1)
                .truncationMode(.tail)
                .layoutPriority(1)

            if showsVerification {
                Image(systemName: "checkmark.circle.fill")
                    .font(.caption2)
                    .foregroundStyle(badgeColor)
                    .accessibilityLabel("Verified")
            }

            if author.labels.contains(where: { $0.value == "bot" && !$0.isNegation }) {
                Image(systemName: "gearshape.2.fill")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("Bot Account")
            }

            if let pronouns = ProfilePronouns.display(author.pronouns) {
                Text(pronouns)
                    .font(.caption)
                    .fontWeight(.regular)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .fontWeight(.semibold)
        .foregroundStyle(.primary)
        .lineLimit(1)
        .layoutPriority(2)
        .task(id: verifierTaskID) {
            remoteIssuer = nil
            let issuer = await services.remoteVerifications.issuer(
                subjectDID: author.did,
                verifierDIDs: settings.first?.trustedVerifierDIDs ?? []
            )
            if !Task.isCancelled { remoteIssuer = issuer }
        }
    }

    private var badgeColor: Color {
        let key = showsBlueskyVerification ? "bluesky" : (remoteIssuer ?? "")
        return settings.first?.verifierColors[key].flatMap(AppThemeColor.badgeColor) ?? .accentColor
    }

    private var verifierTaskID: String {
        "\(author.did)|\((settings.first?.trustedVerifierDIDs ?? []).joined(separator: ","))"
    }

    private var showsBlueskyVerification: Bool {
        !author.verifications.isEmpty
            && (settings.first?.includesBlueskyVerification ?? true)
    }

    private var showsVerification: Bool {
        guard author.did != Self.jerryDID || (settings.first?.verifiesJerry ?? true) else {
            return false
        }
        return showsBlueskyVerification || remoteIssuer != nil
    }
}
