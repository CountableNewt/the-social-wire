import Charts
import Feeds
import SwiftUI

struct CashtagCardsView: View {
    let text: String
    let facets: [TimelineFacet]

    @Environment(SocialEnvironment.self) private var social
    @Environment(\.showsInlineStockCharts) private var showsInlineStockCharts
    @Environment(\.accessibilityDifferentiateWithoutColor) private var differentiateWithoutColor
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.colorSchemeContrast) private var contrast
    @State private var charts: [MarketChart] = []
    @State private var selectedTicker: String?
    @State private var range = "1M"
    @State private var selectedDate: Date?
    @State private var isLoading = false

    private let ranges = ["1D", "1W", "1M", "3M", "1Y", "5Y"]

    var body: some View {
        let candidates = showsInlineStockCharts ? CashtagTickerDetector.tickers(in: text, facets: facets) : []
        Group {
        if let chart = charts.first(where: { $0.ticker == selectedTicker }) ?? charts.first {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: "$\(chart.ticker.replacingOccurrences(of: "-", with: "."))")
                            .font(.headline)
                        if let name = chart.name {
                            Text(name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                    Spacer()
                    if let value = displayedValue(chart) {
                        Text(value, format: .currency(code: "USD"))
                            .font(.headline.monospacedDigit())
                    }
                }

                if let movement = chart.change {
                    HStack(spacing: 4) {
                        Image(systemName: chart.trend == .rising ? "arrow.up.right" : chart.trend == .falling ? "arrow.down.right" : "minus")
                            .accessibilityHidden(true)
                        Text(movement, format: .percent.precision(.fractionLength(2)).sign(strategy: .always()))
                    }
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.primary)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Change over \(chart.range): \(movement, format: .percent.precision(.fractionLength(2)).sign(strategy: .always()))")
                }

                let points = chart.bars.compactMap { bar -> (date: Date, value: Double)? in
                    guard let date = bar.timestamp, let value = bar.closeValue else { return nil }
                    return (date, value)
                }
                if points.count > 1 {
                    Chart(points, id: \.date) { point in
                        LineMark(x: .value("Date", point.date), y: .value("Price", point.value))
                            .foregroundStyle(lineColor(for: chart.trend))
                            .lineStyle(StrokeStyle(lineWidth: 3, dash: differentiateWithoutColor && chart.trend == .falling ? [6, 3] : []))
                        if let selectedDate, point.date == nearestDate(to: selectedDate, in: chart) {
                            RuleMark(x: .value("Date", point.date))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .chartYScale(domain: .automatic(includesZero: false))
                    .chartXAxis(.hidden)
                    .chartYAxis(.hidden)
                    .chartXSelection(value: $selectedDate)
                    .frame(height: 130)
                    .accessibilityLabel("Price History")
                } else {
                    ContentUnavailableView("Chart Data Unavailable", systemImage: "chart.line.uptrend.xyaxis")
                        .frame(minHeight: 130)
                }

                if let selectedDate, let date = nearestDate(to: selectedDate, in: chart) {
                    Text(date, format: .dateTime.year().month().day().hour().minute())
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                if isLoading {
                    ProgressView("Loading Chart")
                        .font(.caption)
                }

                Picker("Chart Range", selection: $range) {
                    ForEach(ranges, id: \.self) { value in
                        Text(verbatim: value).tag(value)
                    }
                }
                .pickerStyle(.segmented)

                if charts.count > 1 {
                    ScrollView(.horizontal) {
                        HStack {
                            ForEach(charts, id: \.ticker) { item in
                                Button {
                                    selectedTicker = item.ticker
                                    selectedDate = nil
                                } label: {
                                    Text(verbatim: "$\(item.ticker.replacingOccurrences(of: "-", with: "."))")
                                        .font(.caption.bold())
                                        .padding(.horizontal, 10)
                                        .frame(minHeight: 44)
                                        .background(item.ticker == chart.ticker ? Color.accentColor.opacity(0.15) : .clear, in: .capsule)
                                }
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(item.ticker == chart.ticker ? .isSelected : [])
                            }
                        }
                    }
                    .scrollIndicators(.hidden)
                }

                HStack {
                    Text("Tiingo")
                    if chart.stale == true || chart.quote?.stale == true {
                        Text("Delayed")
                    }
                    Spacer()
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            .padding()
            .background(.fill.quaternary, in: .rect(cornerRadius: 12))
            .overlay { RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5) }
            .accessibilityIdentifier("cashtag-stock-cards")
        } else {
            Color.clear.frame(height: 0).accessibilityHidden(true)
        }
        }
        .task(id: candidates + [range]) {
            selectedDate = nil
            await load(candidates: candidates, range: range)
        }
        .onChange(of: candidates) {
            charts = []
            selectedTicker = nil
        }
    }

    private func lineColor(for trend: MarketChart.Trend) -> Color {
        let dark = colorScheme == .dark
        switch (trend, contrast) {
        case (.rising, .increased):
            return dark ? Color(red: 0.55, green: 1, blue: 0.63) : Color(red: 0.02, green: 0.32, blue: 0.12)
        case (.rising, _):
            return dark ? Color(red: 0.39, green: 0.84, blue: 0.49) : Color(red: 0.06, green: 0.43, blue: 0.18)
        case (.falling, .increased):
            return dark ? Color(red: 1, green: 0.62, blue: 0.63) : Color(red: 0.52, green: 0.04, blue: 0.10)
        case (.falling, _):
            return dark ? Color(red: 1, green: 0.42, blue: 0.44) : Color(red: 0.68, green: 0.10, blue: 0.16)
        case (.unchanged, _):
            return .secondary
        }
    }

    private func load(candidates: [String], range: String) async {
        isLoading = true
        defer { if !Task.isCancelled { isLoading = false } }
        let tickers = Array(candidates.prefix(10))
        let cache = social.marketCharts
        await withTaskGroup(of: (Int, MarketChart?).self) { group in
            for (index, candidate) in tickers.enumerated() {
                group.addTask {
                    let ticker = candidate.replacingOccurrences(of: ".", with: "-")
                    return (index, try? await cache.chart(ticker: ticker, range: range))
                }
            }
            var loaded: [Int: MarketChart] = [:]
            for await (index, chart) in group {
                guard !Task.isCancelled else { group.cancelAll(); return }
                if let chart {
                    loaded[index] = chart
                    charts = loaded.keys.sorted().compactMap { loaded[$0] }
                }
            }
            if !Task.isCancelled, loaded.isEmpty { charts = [] }
        }
    }

    private func nearestDate(to date: Date, in chart: MarketChart) -> Date? {
        chart.bars.compactMap(\.timestamp).min { abs($0.timeIntervalSince(date)) < abs($1.timeIntervalSince(date)) }
    }

    private func displayedValue(_ chart: MarketChart) -> Double? {
        if let selectedDate, let nearest = nearestDate(to: selectedDate, in: chart) {
            return chart.bars.first(where: { $0.timestamp == nearest })?.closeValue
        }
        return chart.quote.flatMap { Double($0.price) } ?? chart.bars.last?.closeValue
    }
}
