import Foundation

/// Where a live post's updates go: a Bluesky thread, a standard.site article, or both.
enum LivePostDestination: String, CaseIterable, Identifiable {
    case bluesky, blog, both

    var id: String { rawValue }

    var title: LocalizedStringResource {
        switch self {
        case .bluesky: "Bluesky Thread"
        case .blog: "Blog Post"
        case .both: "Bluesky and Blog"
        }
    }

    var postsToBluesky: Bool { self != .blog }
    var postsToBlog: Bool { self != .bluesky }
}
