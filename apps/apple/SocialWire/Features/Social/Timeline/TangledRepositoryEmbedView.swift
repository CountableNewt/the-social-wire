import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

struct TangledRepositoryEmbedView: View {
    let metadata: TangledRepositoryMetadata
    let destination: URL

    private func languageColor(_ index: Int) -> Color {
        let colors: [Color] = [.blue, .orange, .purple, .green, .pink, .teal]
        return colors[index % colors.count]
    }

    @ViewBuilder private var statistics: some View {
        if let count = metadata.stars { Label("\(count) Stars", systemImage: "star") }
        if let count = metadata.forks { Label("\(count) Forks", systemImage: "tuningfork") }
        if let count = metadata.issues { Label("\(count) Issues", systemImage: "exclamationmark.circle") }
        if let count = metadata.pulls { Label("\(count) Pull Requests", systemImage: "arrow.triangle.pull") }
    }

    var body: some View {
        Link(destination: destination) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label("Repository", systemImage: "chevron.left.forwardslash.chevron.right")
                        .font(.caption.weight(.semibold))
                    Spacer()
                    Text(metadata.provider).font(.caption)
                }
                .foregroundStyle(.secondary)

                Text(metadata.name)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                Text(verbatim: "@\(metadata.owner)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                if let description = metadata.description, !description.isEmpty {
                    Text(description)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(3)
                }
                if metadata.stars != nil || metadata.forks != nil || metadata.issues != nil || metadata.pulls != nil {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 14) { statistics }
                        VStack(alignment: .leading, spacing: 6) { statistics }
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                if let branch = metadata.branch, !branch.isEmpty {
                    Label(branch, systemImage: "arrow.triangle.branch")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                if !metadata.languages.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        GeometryReader { geometry in
                            HStack(spacing: 0) {
                                ForEach(Array(metadata.languages.enumerated()), id: \.offset) { index, language in
                                    Rectangle()
                                        .fill(languageColor(index))
                                        .frame(width: geometry.size.width * language.fraction)
                                }
                                Spacer(minLength: 0)
                            }
                            .clipShape(Capsule())
                        }
                        .frame(height: 5)
                        .accessibilityHidden(true)
                        ScrollView(.horizontal) {
                            HStack(spacing: 12) {
                                ForEach(Array(metadata.languages.enumerated()), id: \.offset) { index, language in
                                    HStack(spacing: 5) {
                                        Circle().fill(languageColor(index)).frame(width: 7, height: 7)
                                            .accessibilityHidden(true)
                                        Text(language.name)
                                        Text(language.fraction, format: .percent.precision(.fractionLength(1)))
                                    }
                                }
                            }
                        }
                        .scrollIndicators(.hidden)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    }
                }
                if let commit = metadata.latestCommit {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack {
                            Image(systemName: "point.topleft.down.curvedto.point.bottomright.up")
                            Text(String(commit.sha.prefix(7))).monospaced()
                            if let date = commit.date {
                                Text(date, style: .relative)
                            }
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        Text(commit.message).font(.caption).lineLimit(2)
                    }
                }
                if let knot = metadata.knot, !knot.isEmpty {
                    Label(knot, systemImage: "server.rack")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                if let spindle = metadata.spindle, !spindle.isEmpty {
                    Label(spindle, systemImage: "gearshape.2")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                if !metadata.topics.isEmpty {
                    ScrollView(.horizontal) {
                        HStack(spacing: 6) {
                            ForEach(metadata.topics, id: \.self) { topic in
                                Text(topic)
                                    .font(.caption)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(.fill.tertiary, in: .capsule)
                            }
                        }
                    }
                    .scrollIndicators(.hidden)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(.fill.quaternary, in: .rect(cornerRadius: 12))
            .overlay { RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5) }
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the repository")
        .contextMenu {
            Button {
                let value = metadata.provider == "Knotless"
                    ? "knotless://\(metadata.owner)/\(metadata.name)"
                    : "https://tangled.org/\(metadata.owner)/\(metadata.name).git"
#if os(macOS)
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(value, forType: .string)
#else
                UIPasteboard.general.string = value
#endif
            } label: {
                Label("Copy Clone URL", systemImage: "doc.on.doc")
            }
        }
    }
}
