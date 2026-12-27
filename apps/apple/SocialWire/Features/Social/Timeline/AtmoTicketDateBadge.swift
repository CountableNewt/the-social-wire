import SwiftUI

struct AtmoTicketDateBadge: View {
    let date: Date
    let accentColor: Color

    var body: some View {
        VStack(spacing: 0) {
            Text(date, format: .dateTime.month(.abbreviated))
                .font(.caption2.weight(.semibold))
                .padding(.horizontal, 20)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 4)
                .background {
                    Rectangle().fill(accentColor.opacity(0.22))
                }

            Text(date, format: .dateTime.day())
                .font(.title2.bold().monospacedDigit())
                .padding(.horizontal, 10)
                .padding(.vertical, 4)

            Text(date, format: .dateTime.weekday(.abbreviated))
                .font(.caption2)
                .padding(.bottom, 5)
        }
        .fixedSize(horizontal: true, vertical: false)
        .foregroundStyle(.primary)
        .background(.background, in: .rect(cornerRadius: 8))
        .clipShape(.rect(cornerRadius: 8))
        .accessibilityHidden(true)
    }
}
