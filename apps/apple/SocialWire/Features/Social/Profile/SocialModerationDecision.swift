/// A hidden decision is never revealable; warnings require an explicit action per post.
enum SocialModerationDecision: Int, Comparable, Hashable, Sendable {
    case show
    case warn
    case hide

    static func < (lhs: Self, rhs: Self) -> Bool { lhs.rawValue < rhs.rawValue }
}
