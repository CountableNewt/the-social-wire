import SwiftUI

/// Inline topic picker above the first post of a new root thread.
struct ComposerTopicFieldView: View {
    let topic: EuroskyTopicDraft
    let onChange: (String) -> Void
    let onKnownSpelling: (String) -> Void
    let onDone: () -> Void

    @FocusState private var isFocused: Bool
    @State private var suggestions: [EuroskyTopicView] = []

    private var cleanedTyped: String {
        EuroskyTopicTag.clean(topic.value)
    }

    private var typedKey: String {
        EuroskyTopicTag.key(for: cleanedTyped)
    }

    private var showSuggestions: Bool {
        isFocused && !typedKey.isEmpty
    }

    private var offerNew: Bool {
        showSuggestions && !suggestions.contains { $0.topic == typedKey }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)

                TextField(
                    "Add a Topic",
                    text: Binding(
                        get: { topic.value },
                        set: { onChange($0) }
                    )
                )
                .font(.subheadline.weight(.medium))
                .focused($isFocused)
                .submitLabel(.done)
                .onSubmit {
                    if let first = suggestions.first, first.topic == typedKey {
                        choose(first.displayName)
                    } else if !cleanedTyped.isEmpty {
                        choose(cleanedTyped)
                    } else {
                        finish()
                    }
                }
                .accessibilityLabel("Topic")

                if !topic.value.isEmpty {
                    Button {
                        onChange("")
                        suggestions = []
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear Topic")
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(.fill.quaternary, in: .rect(cornerRadius: 10))

            if isFocused && typedKey.isEmpty {
                Text("Add a topic so people can find this post on the topic’s page.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 4)
            }

            if showSuggestions {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(suggestions) { suggestion in
                        Button {
                            choose(suggestion.displayName)
                        } label: {
                            HStack {
                                Text(verbatim: suggestion.displayName)
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(.primary)
                                    .lineLimit(1)
                                Spacer(minLength: 8)
                                if suggestion.postCount > 0 {
                                    Text("\(suggestion.postCount.formatted()) \(suggestion.postCount == 1 ? "post" : "posts")")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)

                        Divider()
                    }

                    if offerNew {
                        Button {
                            choose(cleanedTyped)
                        } label: {
                            Label("Tag New Topic “\(cleanedTyped)”", systemImage: "plus")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(.tint)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .background(.background.secondary, in: .rect(cornerRadius: 10))
                .overlay {
                    RoundedRectangle(cornerRadius: 10)
                        .strokeBorder(.separator, lineWidth: 0.5)
                }
            }
        }
        .task(id: topic.followsHashtag ? topic.value : "") {
            guard topic.followsHashtag, !topic.value.isEmpty else { return }
            try? await Task.sleep(for: .milliseconds(200))
            guard !Task.isCancelled else { return }
            if let known = try? await EuroskyTopicsClient.shared.topic(named: topic.value) {
                onKnownSpelling(known.displayName)
            }
        }
        .task(id: isFocused ? topic.value : "") {
            guard isFocused, !typedKey.isEmpty else {
                suggestions = []
                return
            }
            try? await Task.sleep(for: .milliseconds(200))
            guard !Task.isCancelled else { return }
            let found = (try? await EuroskyTopicsClient.shared.searchTopics(query: topic.value)) ?? []
            guard !Task.isCancelled else { return }
            suggestions = found
        }
    }

    private func choose(_ value: String) {
        onChange(value)
        finish()
    }

    private func finish() {
        isFocused = false
        suggestions = []
        onDone()
    }
}
