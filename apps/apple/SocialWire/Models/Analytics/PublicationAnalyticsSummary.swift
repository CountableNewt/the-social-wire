import Foundation

struct PublicationAnalyticsSummary: Decodable, Sendable {
    struct Publication: Decodable, Identifiable, Sendable {
        let uri: String
        let name: String
        let documents: Int
        let subscribers: Int?
        let recommendations: Int?
        let recommendationCoverageComplete: Bool
        var id: String { uri }
    }

    let publications: [Publication]
    let inventoryComplete: Bool
}
