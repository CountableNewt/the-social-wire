import Charts
import SwiftUI

struct AnalyticsTrendView: View {
    let points: [CreatorAnalyticsSummary.Point]
    @State private var metric = Metric.views

    private enum Metric: String, CaseIterable, Identifiable {
        case views = "Views"
        case impressions = "Impressions"
        case clicks = "Outbound Clicks"
        case likes = "Likes"
        var id: String { rawValue }

        func value(_ point: CreatorAnalyticsSummary.Point) -> Int? {
            switch self {
            case .views: point.views
            case .impressions: point.impressions
            case .clicks: point.outboundClicks
            case .likes: point.likes
            }
        }
    }

    var body: some View {
        Section("Trends") {
            Picker("Metric", selection: $metric) {
                ForEach(Metric.allCases) { Text($0.rawValue).tag($0) }
            }
            if points.contains(where: { metric.value($0) != nil }) {
                Chart(points.sorted { $0.day < $1.day }) { point in
                    if let value = metric.value(point) {
                        BarMark(x: .value("Day (UTC)", point.day), y: .value(metric.rawValue, value))
                            .accessibilityLabel(point.day)
                            .accessibilityValue("\(value) \(metric.rawValue)")
                    }
                }
                .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) }
                .frame(height: 220)
                .accessibilityLabel("\(metric.rawValue) by UTC Day")
            } else {
                ContentUnavailableView("No Trend Data Yet", systemImage: "chart.bar")
            }
            Text("Traffic measures activity within Social Wire, not platform-wide impressions. Engagement snapshots are cumulative; unavailable metrics are shown as a dash.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }
}
