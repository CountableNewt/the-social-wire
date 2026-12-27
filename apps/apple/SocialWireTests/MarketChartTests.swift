import Foundation
import Testing
@testable import SocialWire

@Suite("Market chart data")
struct MarketChartTests {
    @Test("Decodes AppView decimal strings and daily and intraday bars")
    func decodeChart() throws {
        let data = Data("""
        {"ticker":"AAPL","name":"Apple","range":"1D","stale":false,
         "quote":{"price":"192.50","asOf":"2026-12-09T15:00:00Z","stale":false},
         "bars":[
           {"date":"2026-12-08","open":"190","high":"192","low":"189","close":"191.25","volume":100},
           {"date":"2026-12-09T14:30:00Z","open":"191","high":"193","low":"190","close":"192.50","volume":50}
         ]}
        """.utf8)
        let chart = try JSONDecoder().decode(MarketChart.self, from: data)
        #expect(chart.ticker == "AAPL")
        #expect(chart.bars.map(\.closeValue) == [191.25, 192.5])
        #expect(chart.bars.allSatisfy { $0.timestamp != nil })
        #expect(chart.quote?.price == "192.50")
    }
    @Test("Trend follows the first and last valid plotted prices", arguments: [
        ("100", "120", MarketChart.Trend.rising),
        ("100", "80", MarketChart.Trend.falling),
        ("100", "100", MarketChart.Trend.unchanged)
    ])
    func trend(first: String, last: String, expected: MarketChart.Trend) throws {
        let data = Data("""
        {"ticker":"TEST","range":"1M","bars":[
          {"date":"2026-12-01","open":"1","high":"1","low":"1","close":"\(first)","volume":1},
          {"date":"2026-12-02","open":"1","high":"1","low":"1","close":"\(last)","volume":1},
          {"date":"invalid","open":"1","high":"1","low":"1","close":"999","volume":1}
        ]}
        """.utf8)
        let chart = try JSONDecoder().decode(MarketChart.self, from: data)
        #expect(chart.trend == expected)
    }
}
