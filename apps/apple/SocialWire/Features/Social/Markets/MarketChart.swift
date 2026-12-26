import Foundation

struct MarketChart: Decodable, Sendable {
    let ticker: String
    let name: String?
    let exchange: String?
    let range: String
    let bars: [MarketBar]
    let quote: MarketQuote?
    let stale: Bool?

    enum Trend: Equatable {
        case rising, falling, unchanged
    }

    var change: Double? {
        let values = bars.compactMap { bar in
            bar.timestamp == nil ? nil : bar.closeValue
        }
        guard let first = values.first, first > 0, let last = values.last else { return nil }
        return (last - first) / first
    }

    var trend: Trend {
        guard let change else { return .unchanged }
        if change > 0 { return .rising }
        if change < 0 { return .falling }
        return .unchanged
    }
}

struct MarketQuote: Decodable, Sendable {
    let price: String
    let asOf: String
    let stale: Bool?
}

struct MarketBar: Decodable, Identifiable, Sendable {
    let date: String
    let open: String
    let high: String
    let low: String
    let close: String
    let volume: Int64

    var id: String { date }
    var closeValue: Double? {
        guard let value = Double(close), value.isFinite else { return nil }
        return value
    }

    var timestamp: Date? {
        if date.count == 10 {
            return ISO8601DateFormatter().date(from: date + "T00:00:00Z")
        }
        return ISO8601DateFormatter().date(from: date)
            ?? ISO8601DateFormatter.fractional.date(from: date)
    }
}

private extension ISO8601DateFormatter {
    static var fractional: ISO8601DateFormatter {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }
}
