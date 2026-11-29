import SwiftUI

struct ScheduledItemRow: View {
    let item: SkejScheduleSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Label(item.status.title, systemImage: item.status.systemImage)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(statusColor)
                if item.isArticle {
                    Text("Article").font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                if let date = item.date {
                    Text(date, format: .dateTime.month(.abbreviated).day().hour().minute())
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            Text(item.previewText.isEmpty ? "Untitled" : item.previewText)
                .lineLimit(3)
            if let failure = item.lastError, item.status == .failed || item.status == .blocked {
                Text(failure.message).font(.caption).foregroundStyle(.red).lineLimit(2)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private var statusColor: Color {
        switch item.status {
        case .failed, .blocked: .red
        case .published: .green
        case .canceled: .secondary
        default: .accentColor
        }
    }
}
