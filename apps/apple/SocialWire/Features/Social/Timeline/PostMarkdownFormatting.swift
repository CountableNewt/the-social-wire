import Foundation
import SwiftUI

/// Format the displayed text after facets are applied, retaining their link attributes.
enum PostMarkdownFormatting {
    static func render(_ source: AttributedString) -> AttributedString {
        var text = source
        for (pattern, intent) in [
            (#"\*\*([^*\n]+)\*\*"#, InlinePresentationIntent.stronglyEmphasized),
            (#"__([^_\n]+)__"#, .stronglyEmphasized),
            (#"(?<!\*)\*([^*\n]+)\*(?!\*)"#, .emphasized),
            (#"(?<!_)_([^_\n]+)_(?!_)"#, .emphasized),
            (#"~~([^~\n]+)~~"#, .strikethrough)
        ] {
            replaceMatches(pattern, in: &text) { replacement in
                for run in replacement.runs {
                    let previous = run.inlinePresentationIntent ?? []
                    replacement[run.range].inlinePresentationIntent = previous.union(intent)
                }
            }
        }
        let sourceText = String(text.characters)
        if let expression = try? NSRegularExpression(pattern: #"\[([^\]\n]+)\]\((https?://[^\s)]+)\)"#) {
            for match in expression.matches(in: sourceText, range: NSRange(sourceText.startIndex..., in: sourceText)).reversed() {
                guard let whole = Range(match.range, in: sourceText), let label = Range(match.range(at: 1), in: sourceText),
                      let destination = Range(match.range(at: 2), in: sourceText),
                      !isEscaped(whole.lowerBound, in: sourceText), !isInsideCode(whole.lowerBound, in: sourceText),
                      let target = Range(whole, in: text), let content = Range(label, in: text) else { continue }
                var replacement = AttributedString(text[content])
                replacement.link = URL(string: String(sourceText[destination]))
                text.replaceSubrange(target, with: replacement)
            }
        }
        replaceMatches(#"`([^`\n]+)`"#, in: &text) { replacement in
            replacement.inlinePresentationIntent = .code
            replacement.font = .system(.body, design: .monospaced)
            replacement.backgroundColor = .secondary.opacity(0.15)
        }
        unescape(&text)
        return text
    }

    private static func isEscaped(_ index: String.Index, in text: String) -> Bool {
        text[..<index].reversed().prefix(while: { $0 == "\\" }).count % 2 == 1
    }

    private static func isInsideCode(_ index: String.Index, in text: String) -> Bool {
        var count = 0
        for position in text[..<index].indices where text[position] == "`" && !isEscaped(position, in: text) { count += 1 }
        return count % 2 == 1
    }

    private static func unescape(_ text: inout AttributedString) {
        let source = String(text.characters)
        guard let expression = try? NSRegularExpression(pattern: #"\\([\\`*_{}\[\]()#+\-.!>~])"#) else { return }
        for match in expression.matches(in: source, range: NSRange(source.startIndex..., in: source)).reversed() {
            guard let whole = Range(match.range, in: source), let value = Range(match.range(at: 1), in: source),
                  let target = Range(whole, in: text), let contents = Range(value, in: text),
                  !text[target].runs.contains(where: { $0.inlinePresentationIntent?.contains(.code) == true }) else { continue }
            text.replaceSubrange(target, with: AttributedString(text[contents]))
        }
    }

    private static func replaceMatches(_ pattern: String, in text: inout AttributedString, style: (inout AttributedString) -> Void) {
        let source = String(text.characters)
        guard let expression = try? NSRegularExpression(pattern: pattern) else { return }
        for match in expression.matches(in: source, range: NSRange(source.startIndex..., in: source)).reversed() {
            guard let whole = Range(match.range, in: source), let contents = Range(match.range(at: 1), in: source),
                  !isEscaped(whole.lowerBound, in: source), !isEscaped(contents.upperBound, in: source),
                  !isInsideCode(whole.lowerBound, in: source),
                  let target = Range(whole, in: text), let content = Range(contents, in: text) else { continue }
            var replacement = AttributedString(text[content])
            style(&replacement)
            text.replaceSubrange(target, with: replacement)
        }
    }

    /// Return source and selected content offsets; selecting text twice toggles the same markers.
    static func toggle(_ text: String, selection: Range<Int>, marker: String) -> (text: String, selection: Range<Int>) {
        let characters = Array(text), markers = Array(marker)
        let start = min(max(0, selection.lowerBound), characters.count)
        let end = min(max(start, selection.upperBound), characters.count)
        let precedingRun = characters[..<start].reversed().prefix(while: { String($0) == marker }).count
        let followingRun = characters[end...].prefix(while: { String($0) == marker }).count
        let allowsRemoval = marker != "*" || (precedingRun % 2 == 1 && followingRun % 2 == 1)
        if allowsRemoval, start >= markers.count, end + markers.count <= characters.count,
           Array(characters[(start - markers.count)..<start]) == markers,
           Array(characters[end..<(end + markers.count)]) == markers {
            let updated = Array(characters[..<(start - markers.count)]) + Array(characters[start..<end]) + Array(characters[(end + markers.count)...])
            return (String(updated), (start - markers.count)..<(end - markers.count))
        }
        let updated = Array(characters[..<start]) + markers + Array(characters[start..<end]) + markers + Array(characters[end...])
        return (String(updated), (start + markers.count)..<(end + markers.count))
    }
}
