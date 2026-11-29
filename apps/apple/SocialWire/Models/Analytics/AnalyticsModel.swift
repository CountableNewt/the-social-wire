import Foundation
import Observation

@MainActor
@Observable
final class AnalyticsModel {
    private(set) var summary: CreatorAnalyticsSummary?
    private(set) var bluesky: BlueskyAnalyticsSummary?
    private(set) var publications: PublicationAnalyticsSummary?
    private(set) var errors: [String] = []
    private(set) var isLoading = false
    private var generation = UUID()

    func load(gateway: SocialWireGatewayClient, auth: ATProtoOAuthService, days: Int, refresh: Bool = false) async {
        let requestID = UUID()
        generation = requestID
        let identity = auth.loginIdentity
        summary = nil
        bluesky = nil
        publications = nil
        errors = []
        isLoading = false
        guard let did = auth.session?.did else { return }
        isLoading = true
        defer { if generation == requestID { isLoading = false } }

        func ownsRequest() -> Bool {
            !Task.isCancelled && generation == requestID && auth.loginIdentity == identity && auth.session?.did == did
        }
        do {
            let result = try await gateway.analyticsSummary(days: days, refresh: refresh, expectedViewer: did)
            guard ownsRequest() else { return }
            summary = result
        } catch {
            guard ownsRequest() else { return }
            errors.append("Trends: " + error.localizedDescription)
        }
        do {
            let result = try await gateway.blueskyAnalytics(days: days, expectedViewer: did)
            guard ownsRequest() else { return }
            bluesky = result
        } catch {
            guard ownsRequest() else { return }
            errors.append("Bluesky: " + error.localizedDescription)
        }
        do {
            let result = try await gateway.publicationAnalytics(expectedViewer: did)
            guard ownsRequest() else { return }
            publications = result
        } catch {
            guard ownsRequest() else { return }
            errors.append("Publications: " + error.localizedDescription)
        }
    }
}
