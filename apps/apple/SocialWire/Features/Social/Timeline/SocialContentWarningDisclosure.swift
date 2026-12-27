import SwiftUI

struct SocialContentWarningDisclosure: View {
    let isRevealed: Bool
    var title: LocalizedStringKey = "Content Warning"
    var labelNames: [String] = []
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 12) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.primary)
                    if !labelNames.isEmpty {
                        Text(labelNames.formatted(.list(type: .and)))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    Text(isRevealed ? "Hide Content" : "Show Content")
                        .font(.subheadline)
                        .foregroundStyle(.tint)
                }

                Spacer(minLength: 8)

                Image(systemName: isRevealed ? "chevron.up" : "chevron.down")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(.fill.quaternary, in: .rect(cornerRadius: 12))
            .contentShape(.rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .padding(.vertical, 8)
        .accessibilityLabel(title)
        .accessibilityValue(labelNames.isEmpty ? Text("") : Text(labelNames.formatted(.list(type: .and))))
        .accessibilityHint(isRevealed ? "Hide Content" : "Show Content")
    }
}
