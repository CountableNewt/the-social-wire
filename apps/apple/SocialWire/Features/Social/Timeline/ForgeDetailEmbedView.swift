import SwiftUI

struct ForgeDetailEmbedView: View {
    let metadata: ForgeDetailMetadata
    let destination: URL
    var fallbackTitle: String = ""
    var fallbackDescription: String = ""

    private var title: LocalizedStringResource {
        switch metadata.kind {
        case .issue: "Issue"
        case .pull: "Pull Request"
        case .commit: "Commit"
        case .profile: "Profile"
        case .pipeline: "Pipeline"
        }
    }

    private var symbol: String {
        switch metadata.kind {
        case .issue: "exclamationmark.circle"
        case .pull: "arrow.triangle.pull"
        case .commit: "point.topleft.down.curvedto.point.bottomright.up"
        case .profile: "person.crop.circle"
        case .pipeline: "gearshape.2"
        }
    }

    private var displayTitle: String {
        guard metadata.provider == "Tangled", !fallbackTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return metadata.title }
        switch metadata.kind {
        case .commit, .pipeline: return fallbackTitle
        default: return metadata.title
        }
    }

    private var displayDescription: String? {
        if let description = metadata.description, !description.isEmpty { return description }
        return fallbackDescription.isEmpty ? nil : fallbackDescription
    }

    @ViewBuilder private var profileCounts: some View {
        if let count = metadata.repositoryCount { Text("\(count) Repositories") }
        if let count = metadata.stringCount { Text("\(count) Strings") }
        if let count = metadata.followerCount { Text("\(count) Followers") }
        if let count = metadata.followingCount { Text("\(count) Following") }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Link(destination: destination) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Label(title, systemImage: symbol)
                    Spacer()
                    Text(metadata.provider)
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                if case .profile = metadata.kind {
                    AsyncImage(url: metadata.avatarURL) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Image(systemName: "person.crop.circle.fill")
                            .resizable().scaledToFit().foregroundStyle(.secondary)
                    }
                    .frame(width: 44, height: 44)
                    .clipShape(.rect(cornerRadius: 10))
                    .accessibilityHidden(true)
                }
                Text(metadata.heading)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Text(displayTitle)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .lineLimit(3)
                if let pronouns = metadata.pronouns, !pronouns.isEmpty {
                    Text(pronouns).font(.caption).foregroundStyle(.secondary)
                }
                if let location = metadata.location, !location.isEmpty {
                    Label(location, systemImage: "mappin").font(.caption).foregroundStyle(.secondary)
                }
                if metadata.repositoryCount != nil || metadata.stringCount != nil || metadata.followerCount != nil || metadata.followingCount != nil {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 10) { profileCounts }
                        VStack(alignment: .leading, spacing: 4) { profileCounts }
                    }
                    .font(.caption).foregroundStyle(.secondary)
                }
                if let number = metadata.ticketNumber {
                    Text(verbatim: "#\(number)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                if let description = displayDescription, !description.isEmpty {
                    Text(description)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(4)
                }
                if let author = metadata.author, !author.isEmpty {
                    Label(author, systemImage: "person")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                if metadata.sourceBranch != nil || metadata.targetBranch != nil {
                    HStack(spacing: 5) {
                        Image(systemName: "arrow.triangle.branch")
                        if let source = metadata.sourceBranch, !source.isEmpty { Text(source).lineLimit(1) }
                        if metadata.sourceBranch != nil && metadata.targetBranch != nil {
                            Image(systemName: "arrow.right")
                        }
                        if let target = metadata.targetBranch, !target.isEmpty { Text(target).lineLimit(1) }
                    }
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                }
                if let spindle = metadata.spindle, !spindle.isEmpty {
                    Label(spindle, systemImage: "gearshape.2")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                if let rounds = metadata.roundCount, rounds > 0 {
                    Text("\(rounds) Rounds").font(.caption).foregroundStyle(.secondary)
                }
                if let date = metadata.createdAt {
                    Text(date, style: .relative).font(.caption).foregroundStyle(.secondary)
                }
                if let comments = metadata.commentCount {
                    Label("\(comments) Comments", systemImage: "bubble.left")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if !metadata.labels.isEmpty {
                    ScrollView(.horizontal) {
                        HStack(spacing: 6) {
                            ForEach(metadata.labels, id: \.self) { label in
                                Text(label)
                                    .font(.caption)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(.fill.tertiary, in: .capsule)
                            }
                        }
                    }
                    .scrollIndicators(.hidden)
                }
                if let files = metadata.changedFiles, let additions = metadata.additions, let deletions = metadata.deletions {
                    HStack(spacing: 10) {
                        Label("\(files) Files", systemImage: "doc")
                        Text("+\(additions)").foregroundStyle(.green)
                        Text("−\(deletions)").foregroundStyle(.red)
                    }
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
                }
                if let file = metadata.diffFile, !metadata.diffLines.isEmpty {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(file).foregroundStyle(.secondary).lineLimit(1)
                        ForEach(Array(metadata.diffLines.enumerated()), id: \.offset) { _, line in
                            Text(verbatim: "\(line.kind == "+" ? "+" : line.kind == "-" ? "−" : " ") \(line.text)")
                                .foregroundStyle(line.kind == "+" ? .green : line.kind == "-" ? .red : .primary)
                                .lineLimit(1)
                        }
                    }
                    .font(.caption2.monospaced())
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(8)
                    .background(.fill.tertiary, in: .rect(cornerRadius: 6))
                }
                if let status = metadata.status {
                    switch status.lowercased() {
                    case "open": Label("Open", systemImage: "circle.dotted").font(.caption).foregroundStyle(.green)
                    case "closed": Label("Closed", systemImage: "checkmark.circle").font(.caption).foregroundStyle(.secondary)
                    case "merged": Label("Merged", systemImage: "arrow.triangle.merge").font(.caption).foregroundStyle(.purple)
                    default: Text(status).font(.caption.monospaced()).foregroundStyle(.secondary)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the linked page")
            if let website = metadata.websiteURL {
                Link(destination: website) {
                    Label(website.host ?? website.absoluteString, systemImage: "link")
                        .font(.caption).lineLimit(1)
                }
                .buttonStyle(.plain)
            }
            ForEach(metadata.pinnedRepositories, id: \.url) { repo in
                Link(destination: repo.url) {
                    VStack(alignment: .leading, spacing: 3) {
                        Label(repo.name, systemImage: "book.closed")
                            .font(.caption.weight(.semibold))
                        if let description = repo.description, !description.isEmpty {
                            Text(description).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(8)
                    .background(.fill.tertiary, in: .rect(cornerRadius: 8))
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the repository")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(.fill.quaternary, in: .rect(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).stroke(.separator, lineWidth: 0.5) }
    }
}
