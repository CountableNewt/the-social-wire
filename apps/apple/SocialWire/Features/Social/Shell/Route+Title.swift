import Navigation
import SwiftUI

extension Route {
    func title(terms: SocialTerminology) -> LocalizedStringResource {
        switch self {
        case .thread: "\(terms.post.rawValue)"
        case .profile: "Profile"
        case .feed: "Feed"
        case .list: "List"
        case let .hashtag(tag):
            if let topic = EuroskyTopicTag.topicFromRoutePayload(tag) {
                "\(topic)"
            } else {
                "#\(tag)"
            }
        case .conversation: "Chat"
        case .likedBy: "Liked By"
        case .repostedBy: "Reposted By"
        case .quotes: "Quotes"
        case .followers: "\(terms.followers)"
        case .following: "Following"
        case .labeler: "Labeler"
        case .settings: "Settings"
        }
    }
}
