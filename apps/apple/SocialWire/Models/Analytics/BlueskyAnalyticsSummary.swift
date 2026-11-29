import Foundation

struct BlueskyAnalyticsSummary: Decodable, Sendable {
    struct Profile: Decodable, Sendable {
        let followers: Int?
        let following: Int?
        let posts: Int?
    }

    struct Activity: Decodable, Sendable {
        let posts: Int
        let replies: Int
        let postsPerDay: Double
    }

    struct Post: Decodable, Identifiable, Sendable {
        let uri: String
        let title: String
        let url: String
        let engagement: CreatorAnalyticsSummary.Engagement?
        var id: String { uri }
    }

    struct Coverage: Decodable, Sendable {
        let feedComplete: Bool
        let feedAvailable: Bool
    }

    let profile: Profile
    let activity: Activity?
    let topPosts: [Post]
    let coverage: Coverage
}
