import Foundation

struct CreatorAnalyticsSummary: Decodable, Sendable {
    struct Engagement: Decodable, Sendable {
        let likes: Int?
        let replies: Int?
        let reposts: Int?
        let quotes: Int?
    }

    struct Tracking: Decodable, Sendable {
        let impressions: Int?
        let views: Int?
        let outboundClicks: Int?
        let ctr: Double?
    }

    struct Totals: Decodable, Sendable {
        let engagement: Engagement?
        let tracking: Tracking
    }

    struct Point: Decodable, Identifiable, Sendable {
        let day: String
        let likes: Int?
        let replies: Int?
        let reposts: Int?
        let quotes: Int?
        let impressions: Int?
        let views: Int?
        let outboundClicks: Int?
        var id: String { day }
    }

    struct Coverage: Decodable, Sendable {
        let inventoryComplete: Bool
        let snapshotStart: String?
        let trackingStart: String?
    }

    let totals: Totals
    let series: [Point]
    let coverage: Coverage
}
