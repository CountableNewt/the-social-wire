import Foundation

struct EuroskyTopicView: Decodable, Identifiable, Hashable, Sendable {
    let topic: String
    let displayName: String
    let tag: String
    let postCount: Int
    let authorCount: Int
    let topicPostCount: Int
    let feed: String?

    var id: String { topic }
}

struct EuroskyTrendView: Decodable, Identifiable, Hashable, Sendable {
    let topic: String
    let displayName: String
    let postCount: Int
    let authorCount: Int
    let startedAt: String
    let status: String?
    let feed: String?
    let link: String

    var id: String { topic }
    var isHot: Bool { status == "hot" }
}

struct EuroskyTrendsResponse: Decodable, Sendable {
    let lang: String
    let trends: [EuroskyTrendView]
}

struct EuroskyTopicPostsSkeleton: Decodable, Sendable {
    struct Item: Decodable, Sendable {
        let post: String
    }

    let cursor: String?
    let feed: [Item]
}
