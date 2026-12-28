import Feeds
import Foundation

enum ShinyPostLabel {
    static let labelerDID = "did:plc:lr5smbne6sydt7gjymthx3ld"
    static let value = "shiny"
    static let oddsText = "1 in 8,192"

    static func isShiny(_ label: TimelineLabel) -> Bool {
        !label.isNegation && label.source == labelerDID && label.value == value
    }

    /// Returns the active Shiny Posts! label on a post when not negated and
    /// permitted by the viewer's moderation snapshot.
    static func activeLabel(
        in labels: [TimelineLabel],
        moderation: SocialModerationSnapshot?
    ) -> TimelineLabel? {
        let isNegated = labels.contains {
            $0.isNegation && $0.source == labelerDID && $0.value == value
        }
        guard !isNegated, let match = labels.first(where: isShiny) else {
            return nil
        }
        if let moderation {
            guard moderation.isSubscribed(to: labelerDID),
                  moderation.showsBadge(source: labelerDID, value: value) else {
                return nil
            }
        }
        return match
    }
}
