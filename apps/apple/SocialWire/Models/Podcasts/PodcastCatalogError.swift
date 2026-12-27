import Foundation

struct PodcastCatalogError: LocalizedError {
    let statusCode: Int
    let message: String

    var errorDescription: String? { message }
}
