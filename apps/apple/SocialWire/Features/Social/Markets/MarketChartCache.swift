import Foundation

@MainActor
final class MarketChartCache {
    private struct Entry {
        let chart: MarketChart
        let expires: Date
    }

    private let gateway: SocialWireGatewayClient
    private let viewerDID: String
    private var entries: [String: Entry] = [:]
    private var pending: [String: Task<MarketChart?, Error>] = [:]

    init(gateway: SocialWireGatewayClient, viewerDID: String) {
        self.gateway = gateway
        self.viewerDID = viewerDID
    }

    func chart(ticker: String, range: String) async throws -> MarketChart? {
        let key = ticker + ":" + range
        if let entry = entries[key], entry.expires > Date() { return entry.chart }
        if let task = pending[key] { return try await task.value }
        let task = Task { try await gateway.marketChart(ticker: ticker, range: range, expectedViewer: viewerDID) }
        pending[key] = task
        defer { pending[key] = nil }
        let chart = try await task.value
        if let chart {
            entries[key] = Entry(chart: chart, expires: Date().addingTimeInterval(300))
        }
        return chart
    }
}
