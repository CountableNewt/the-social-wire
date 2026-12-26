import Foundation
import SwiftUI

struct MentionComposerField: View {
    let prompt: LocalizedStringKey
    @Binding var text: String
    let resolvedMentions: [String: String]
    let focus: FocusState<UUID?>.Binding
    let draftID: UUID
    let accentColor: Color
    let accessory: AnyView?
    let showSuggestions: () -> Void
    let selectMention: (_ handle: String, _ did: String) -> Void

    @State private var typeahead = ActorTypeaheadModel()
    @State private var styledText: AttributedString
    @State private var selection = AttributedTextSelection()

    init(
        prompt: LocalizedStringKey,
        text: Binding<String>,
        resolvedMentions: [String: String],
        focus: FocusState<UUID?>.Binding,
        draftID: UUID,
        accentColor: Color = .accentColor,
        accessory: AnyView? = nil,
        showSuggestions: @escaping () -> Void = {},
        selectMention: @escaping (_ handle: String, _ did: String) -> Void
    ) {
        self.prompt = prompt
        _text = text
        self.resolvedMentions = resolvedMentions
        self.focus = focus
        self.draftID = draftID
        self.accentColor = accentColor
        self.accessory = accessory
        self.showSuggestions = showSuggestions
        self.selectMention = selectMention
        _styledText = State(initialValue: AttributedString(text.wrappedValue))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .topLeading) {
                if styledText.characters.isEmpty {
                    Text(prompt)
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 8)
                        .allowsHitTesting(false)
                }

                // Measure the text without letting the editor claim the entire scroll view.
                Text(verbatim: String(styledText.characters) + "\n")
                    .padding(.horizontal, 5)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .hidden()
                    .accessibilityHidden(true)
                    .frame(minHeight: 52, maxHeight: 200, alignment: .top)
                    .overlay {
                        TextEditor(text: $styledText, selection: $selection)
                            .scrollContentBackground(.hidden)
                            .focused(focus, equals: draftID)
                            .accessibilityLabel(Text(prompt))
                    }
            }
                .onChange(of: styledText) { _, value in
                    let plainText = String(value.characters)
                    if text != plainText {
                        text = plainText
                    }
                    applyFacetStyling()
                    if let query = mentionQuery(in: value) {
                        typeahead.search(query)
                    } else {
                        typeahead.clear()
                    }
                }
                .onChange(of: text) { _, value in
                    guard String(styledText.characters) != value else { return }
                    styledText = AttributedString(value)
                    applyFacetStyling()
                }
                .onChange(of: resolvedMentions) { _, _ in
                    applyFacetStyling()
                }
                .task { applyFacetStyling() }

            if !typeahead.results.isEmpty {
                ForEach(typeahead.results.prefix(4)) { actor in
                    Button {
                        replaceMention(with: actor.handle)
                        selectMention(actor.handle, actor.did)
                        typeahead.clear()
                    } label: {
                        HStack(spacing: 8) {
                            AsyncImage(url: actor.avatar) { image in
                                image.resizable().scaledToFill()
                            } placeholder: {
                                Image(systemName: "person.crop.circle.fill")
                                    .foregroundStyle(.secondary)
                            }
                            .frame(width: 28, height: 28)
                            .clipShape(.circle)

                            Text(actor.displayName ?? actor.handle)
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                            Text(verbatim: "@\(actor.handle)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            Spacer()
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .onChange(of: typeahead.results.isEmpty) { _, isEmpty in
            if !isEmpty, focus.wrappedValue == draftID {
                showSuggestions()
            }
        }
        .preference(
            key: ComposerAccessoryPreferenceKey.self,
            value: focus.wrappedValue == draftID && accessory != nil ? AnyView(accessoryBar) : nil
        )
        .toolbar {
            ToolbarItemGroup(placement: formattingPlacement) {
                if focus.wrappedValue == draftID && accessory == nil {
                    formattingMenu
                }
            }
        }
    }

    private var formattingPlacement: ToolbarItemPlacement {
#if os(macOS)
        .automatic
#else
        .keyboard
#endif
    }

    private var accessoryBar: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 16) {
                if let accessory {
                    accessory
                    Divider()
                        .frame(height: 24)
                        .padding(.horizontal, 8)
                }
                formattingMenu
                    .frame(width: 44, height: 44, alignment: .center)
            }
            .labelStyle(.iconOnly)
        }
        .scrollIndicators(.hidden)
        .frame(maxWidth: 330)
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .glassEffect(.regular, in: .capsule)
    }

    private var formattingMenu: some View {
        Menu("Formatting", systemImage: "textformat") {
            Button("Bold", systemImage: "bold") { format("**") }
            Button("Italic", systemImage: "italic") { format("*") }
            Button("Strikethrough", systemImage: "strikethrough") { format("~~") }
            Button("Inline Code", systemImage: "chevron.left.forwardslash.chevron.right") { format("`") }
            Button("Code Block", systemImage: "curlybraces") { format("\n```\n") }
        }
    }

    private func format(_ marker: String) {
        let range: Range<AttributedString.Index>
        switch selection.indices(in: styledText) {
        case .insertionPoint(let index): range = index..<index
        case .ranges(let ranges):
            guard let first = ranges.ranges.first else { return }
            range = first
        }
        let start = styledText.characters.distance(from: styledText.startIndex, to: range.lowerBound)
        let end = styledText.characters.distance(from: styledText.startIndex, to: range.upperBound)
        let update = PostMarkdownFormatting.toggle(String(styledText.characters), selection: start..<end, marker: marker)
        styledText = AttributedString(update.text)
        let lower = styledText.characters.index(styledText.startIndex, offsetBy: update.selection.lowerBound)
        let upper = styledText.characters.index(styledText.startIndex, offsetBy: update.selection.upperBound)
        selection = AttributedTextSelection(range: lower..<upper)
        text = update.text
        applyFacetStyling()
    }

    private func mentionQuery(in value: AttributedString) -> String? {
        mentionQuery(in: String(value.characters))
    }

    private func mentionQuery(in value: String) -> String? {
        guard let token = value.split(whereSeparator: { $0.isWhitespace }).last,
              token.first == "@", token.count > 1 else { return nil }
        return String(token.dropFirst())
    }

    private func replaceMention(with handle: String) {
        guard let range = text.range(of: #"@[^\s@]*$"#, options: .regularExpression) else { return }
        text.replaceSubrange(range, with: "@\(handle) ")
    }

    private func applyFacetStyling() {
        let plainText = String(styledText.characters)
        var updated = styledText
        let completeRange = updated.startIndex..<updated.endIndex
        updated[completeRange].foregroundColor = nil

        styleMatches(#"https?:\/\/[^\s<>`]+"#, in: plainText, attributedText: &updated)
        styleMatches(#"\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)"#, in: plainText, attributedText: &updated)
        styleMatches(#"(?<![\p{L}\p{N}_])#[\p{L}\p{N}_]+"#, in: plainText, attributedText: &updated)
        styleMatches(#"(?<![\p{L}\p{N}_])\$[\p{L}][\p{L}\p{N}]{0,14}"#, in: plainText, attributedText: &updated)

        for handle in resolvedMentions.keys {
            let escapedHandle = NSRegularExpression.escapedPattern(for: handle)
            styleMatches(
                #"(?<![\p{L}\p{N}_.-])@"# + escapedHandle + #"(?![\p{L}\p{N}_.-])"#,
                in: plainText,
                attributedText: &updated,
                options: [.caseInsensitive]
            )
        }

        if updated != styledText {
            styledText = updated
        }
    }

    private func styleMatches(
        _ pattern: String,
        in plainText: String,
        attributedText: inout AttributedString,
        options: NSRegularExpression.Options = []
    ) {
        guard let expression = try? NSRegularExpression(pattern: pattern, options: options) else { return }
        let matches = expression.matches(
            in: plainText,
            range: NSRange(plainText.startIndex..., in: plainText)
        )
        for match in matches {
            guard let stringRange = Range(match.range, in: plainText),
                  let attributedRange = Range(stringRange, in: attributedText) else { continue }
            attributedText[attributedRange].foregroundColor = accentColor
        }
    }
}
