import Foundation
import SwiftUI

/// Complete untruncated post body resolved from community extension fields
/// (`fullText` from Wafrn, `bridgyOriginalText` from Bridgy Fed).
struct ExtendedPostBody: Equatable, Sendable {
    enum Block: Equatable, Sendable {
        case paragraph(AttributedString)
        case quote(AttributedString)
        case heading(level: Int, AttributedString)
        case code(String)
        case list(ordered: Bool, items: [AttributedString])
        case rule
    }

    let blocks: [Block]
    let plainText: String

    nonisolated static func resolve(record: [String: JSONValue]) -> ExtendedPostBody? {
        if let type = record["$type"]?.string, type != "app.bsky.feed.post" {
            return nil
        }
        // Prefer Mu-style post edits over any stale cross-posted original body.
        if record["updatedAt"]?.string != nil, record["originalText"]?.string != nil {
            return nil
        }
        let candidate: String? = ["fullText", "bridgyOriginalText"]
            .compactMap { record[$0]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first(where: { !$0.isEmpty })
        guard let candidate else { return nil }

        let blocks = looksLikeHTML(candidate)
            ? convertBlocks(parseHTML(candidate))
            : parsePlainTextBlocks(candidate)
        guard !blocks.isEmpty else { return nil }

        let plainText = renderPlainText(blocks)
        let normalizedExtended = collapseWhitespace(plainText)
        guard !normalizedExtended.isEmpty else { return nil }

        let recordText = record["text"]?.string ?? ""
        let normalizedRecord = collapseWhitespace(recordText)
        let isLonger = normalizedExtended.count > normalizedRecord.count
        let trimmedRecord = recordText.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasExplicitTruncation = trimmedRecord.hasSuffix("[...]") && !normalizedExtended.hasSuffix("[...]")
        guard isLonger || hasExplicitTruncation else { return nil }

        return ExtendedPostBody(blocks: blocks, plainText: plainText)
    }
}

private extension ExtendedPostBody {
    final class HTMLNode {
        let tag: String?
        let text: String?
        let href: URL?
        var children: [HTMLNode] = []

        init(text: String) {
            self.tag = nil
            self.text = text
            self.href = nil
        }

        init(tag: String, href: URL? = nil) {
            self.tag = tag
            self.text = nil
            self.href = href
        }
    }

    enum Inline {
        case text(String)
        case lineBreak
        case code(String)
        case strong([Inline])
        case emphasis([Inline])
        case strike([Inline])
        case underline([Inline])
        case link(URL, [Inline])
    }

    nonisolated static let droppedContainerTags: Set<String> = [
        "script", "style", "iframe", "object", "embed", "svg", "math",
        "template", "noscript", "head", "title", "form", "textarea", "select",
    ]

    nonisolated static let voidTags: Set<String> = [
        "area", "base", "br", "col", "embed", "hr", "img", "input",
        "link", "meta", "param", "source", "track", "wbr",
    ]

    nonisolated static let blockTags: Set<String> = [
        "p", "div", "section", "article", "aside", "header", "footer", "main",
        "blockquote", "pre", "ul", "ol", "li", "hr",
        "h1", "h2", "h3", "h4", "h5", "h6",
    ]

    nonisolated static let namedEntities: [String: String] = [
        "amp": "&",
        "lt": "<",
        "gt": ">",
        "quot": "\"",
        "apos": "'",
        "nbsp": "\u{00A0}",
        "hellip": "…",
        "mdash": "—",
        "ndash": "–",
        "lsquo": "‘",
        "rsquo": "’",
        "ldquo": "“",
        "rdquo": "”",
        "copy": "©",
        "trade": "™",
        "middot": "·",
        "bull": "•",
    ]

    nonisolated static func looksLikeHTML(_ value: String) -> Bool {
        value.range(of: #"</?[a-zA-Z][a-zA-Z0-9]*(?:\s[^<>]*)?/?>"#, options: .regularExpression) != nil
    }

    nonisolated static func collapseWhitespace(_ value: String) -> String {
        value
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    nonisolated static func decodeEntities(_ input: String) -> String {
        guard input.contains("&"),
              let regex = try? NSRegularExpression(pattern: #"&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));"#) else {
            return input
        }
        let fullRange = NSRange(input.startIndex..<input.endIndex, in: input)
        let matches = regex.matches(in: input, range: fullRange)
        guard !matches.isEmpty else { return input }

        var output = ""
        var cursor = input.startIndex
        for match in matches {
            guard let whole = Range(match.range, in: input) else { continue }
            output += input[cursor..<whole.lowerBound]
            if let decRange = Range(match.range(at: 1), in: input),
               let code = UInt32(input[decRange]),
               code > 0, let scalar = UnicodeScalar(code) {
                output.append(Character(scalar))
            } else if let hexRange = Range(match.range(at: 2), in: input),
                      let code = UInt32(input[hexRange], radix: 16),
                      code > 0, let scalar = UnicodeScalar(code) {
                output.append(Character(scalar))
            } else if let namedRange = Range(match.range(at: 3), in: input),
                      let replacement = namedEntities[String(input[namedRange]).lowercased()] {
                output += replacement
            } else {
                output += input[whole]
            }
            cursor = whole.upperBound
        }
        output += input[cursor...]
        return output
    }

    nonisolated static func safeHTTPSURL(_ raw: String) -> URL? {
        guard let components = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              components.scheme?.lowercased() == "https",
              components.user == nil,
              components.password == nil,
              components.host?.isEmpty == false,
              let url = components.url else {
            return nil
        }
        return url
    }

    nonisolated static func destinationURL(for httpsURL: URL) -> URL {
        if let host = httpsURL.host?.lowercased(), host == "bsky.app" || host == "www.bsky.app" {
            let parts = httpsURL.pathComponents.filter { $0 != "/" }
            if parts.count == 2, parts[0] == "profile", !parts[1].isEmpty {
                var components = URLComponents()
                components.scheme = "quill"
                components.host = "profile"
                components.queryItems = [URLQueryItem(name: "did", value: parts[1])]
                if let profileURL = components.url {
                    return profileURL
                }
            }
        }
        return httpsURL
    }

    nonisolated static func extractHref(from attributes: String) -> URL? {
        guard let regex = try? NSRegularExpression(
            pattern: #"\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))"#,
            options: [.caseInsensitive]
        ) else { return nil }
        let range = NSRange(attributes.startIndex..<attributes.endIndex, in: attributes)
        guard let match = regex.firstMatch(in: attributes, range: range) else { return nil }
        for group in 1...3 {
            if let capture = Range(match.range(at: group), in: attributes) {
                return safeHTTPSURL(decodeEntities(String(attributes[capture])))
            }
        }
        return nil
    }

    nonisolated static func parseHTML(_ html: String) -> [HTMLNode] {
        guard let regex = try? NSRegularExpression(
            pattern: #"<!--[\s\S]*?-->|</?([a-zA-Z][a-zA-Z0-9]*)([^<>]*?)(/?)>"#
        ) else {
            return [HTMLNode(text: decodeEntities(html))]
        }

        let root = HTMLNode(tag: "root")
        var stack = [root]
        var cursor = html.startIndex
        var skippedTag: String?
        var skippedDepth = 0

        let matches = regex.matches(in: html, range: NSRange(html.startIndex..<html.endIndex, in: html))
        for match in matches {
            guard let whole = Range(match.range, in: html) else { continue }
            if skippedTag == nil, whole.lowerBound > cursor {
                let text = decodeEntities(String(html[cursor..<whole.lowerBound]))
                if !text.isEmpty { stack.last?.children.append(HTMLNode(text: text)) }
            }
            cursor = whole.upperBound

            guard let tagRange = Range(match.range(at: 1), in: html) else { continue } // comment
            let tag = String(html[tagRange]).lowercased()
            let token = html[whole]
            let isClosing = token.hasPrefix("</")
            let isSelfClosing = (Range(match.range(at: 3), in: html).map { !html[$0].isEmpty } ?? false) || voidTags.contains(tag)

            if let activeSkip = skippedTag {
                if tag == activeSkip {
                    if isClosing {
                        skippedDepth -= 1
                        if skippedDepth <= 0 { skippedTag = nil }
                    } else if !isSelfClosing {
                        skippedDepth += 1
                    }
                }
                continue
            }

            if droppedContainerTags.contains(tag) {
                if !isClosing && !isSelfClosing {
                    skippedTag = tag
                    skippedDepth = 1
                }
                continue
            }

            if isClosing {
                if let index = stack.lastIndex(where: { $0.tag == tag }), index > 0 {
                    stack.removeSubrange(index...)
                }
                continue
            }

            if tag == "p", stack.last?.tag == "p" { stack.removeLast() }
            if tag == "li", stack.last?.tag == "li" { stack.removeLast() }

            let attrs = Range(match.range(at: 2), in: html).map { String(html[$0]) } ?? ""
            let node = HTMLNode(tag: tag, href: tag == "a" ? extractHref(from: attrs) : nil)
            stack.last?.children.append(node)
            if !isSelfClosing { stack.append(node) }
        }

        if skippedTag == nil, cursor < html.endIndex {
            let text = decodeEntities(String(html[cursor...]))
            if !text.isEmpty { stack.last?.children.append(HTMLNode(text: text)) }
        }

        return root.children
    }

    nonisolated static func extractRawText(_ nodes: [HTMLNode]) -> String {
        var out = ""
        for node in nodes {
            if let text = node.text {
                out += text
            } else if node.tag == "br" {
                out += "\n"
            } else {
                out += extractRawText(node.children)
            }
        }
        return out
    }

    nonisolated static func splitBareHTTPSURLs(_ text: String) -> [Inline] {
        guard let regex = try? NSRegularExpression(pattern: #"https://[^\s<>]+"#, options: [.caseInsensitive]) else {
            return [.text(text)]
        }
        let matches = regex.matches(in: text, range: NSRange(text.startIndex..<text.endIndex, in: text))
        guard !matches.isEmpty else { return [.text(text)] }

        var result: [Inline] = []
        var cursor = text.startIndex
        for match in matches {
            guard let whole = Range(match.range, in: text) else { continue }
            var matched = String(text[whole])
            var trailing = ""
            while let last = matched.last, ".,!?;:".contains(last) {
                trailing.insert(last, at: trailing.startIndex)
                matched.removeLast()
            }
            while matched.last == ")",
                  matched.filter({ $0 == ")" }).count > matched.filter({ $0 == "(" }).count {
                trailing.insert(")", at: trailing.startIndex)
                matched.removeLast()
            }
            guard let url = safeHTTPSURL(matched) else { continue }
            if whole.lowerBound > cursor {
                result.append(.text(String(text[cursor..<whole.lowerBound])))
            }
            result.append(.link(url, [.text(matched)]))
            if !trailing.isEmpty { result.append(.text(trailing)) }
            cursor = whole.upperBound
        }
        if cursor < text.endIndex {
            result.append(.text(String(text[cursor...])))
        }
        return result.isEmpty ? [.text(text)] : result
    }

    nonisolated static func convertInlines(_ nodes: [HTMLNode], insideLink: Bool = false) -> [Inline] {
        var result: [Inline] = []
        for node in nodes {
            if let text = node.text {
                guard !text.isEmpty else { continue }
                if insideLink { result.append(.text(text)) }
                else { result.append(contentsOf: splitBareHTTPSURLs(text)) }
                continue
            }
            switch node.tag {
            case "br":
                result.append(.lineBreak)
            case "code", "kbd", "samp":
                let text = extractRawText(node.children)
                if !text.isEmpty { result.append(.code(text)) }
            case "strong", "b":
                let children = convertInlines(node.children, insideLink: insideLink)
                if !children.isEmpty { result.append(.strong(children)) }
            case "em", "i":
                let children = convertInlines(node.children, insideLink: insideLink)
                if !children.isEmpty { result.append(.emphasis(children)) }
            case "s", "del":
                let children = convertInlines(node.children, insideLink: insideLink)
                if !children.isEmpty { result.append(.strike(children)) }
            case "u":
                let children = convertInlines(node.children, insideLink: insideLink)
                if !children.isEmpty { result.append(.underline(children)) }
            case "a":
                let children = convertInlines(node.children, insideLink: true)
                guard !children.isEmpty else { continue }
                if !insideLink, let href = node.href {
                    result.append(.link(href, children))
                } else {
                    result.append(contentsOf: children)
                }
            case "p", "div":
                let children = convertInlines(node.children, insideLink: insideLink)
                guard !children.isEmpty else { continue }
                if !result.isEmpty, case .lineBreak = result.last {} else if !result.isEmpty {
                    result.append(.lineBreak)
                    result.append(.lineBreak)
                }
                result.append(contentsOf: children)
            case "img", "hr":
                continue
            default:
                result.append(contentsOf: convertInlines(node.children, insideLink: insideLink))
            }
        }
        return result
    }

    nonisolated static func normalizeInlines(
        _ nodes: [Inline],
        atStart: inout Bool,
        pendingSpace: inout Bool
    ) -> [Inline] {
        var out: [Inline] = []
        for node in nodes {
            switch node {
            case .lineBreak:
                pendingSpace = false
                atStart = true
                out.append(.lineBreak)
            case .text(let value):
                let collapsed = value.replacingOccurrences(of: #"[ \t\r\n]+"#, with: " ", options: .regularExpression)
                if collapsed == " " {
                    if !atStart { pendingSpace = true }
                    continue
                }
                let startsWithSpace = collapsed.hasPrefix(" ")
                let endsWithSpace = collapsed.hasSuffix(" ")
                let core = collapsed.trimmingCharacters(in: .whitespaces)
                guard !core.isEmpty else { continue }
                let prefix = (!atStart && (pendingSpace || startsWithSpace)) ? " " : ""
                pendingSpace = endsWithSpace
                atStart = false
                out.append(.text(prefix + core))
            case .code(let value):
                guard !value.isEmpty else { continue }
                if !atStart && pendingSpace { out.append(.text(" ")) }
                pendingSpace = false
                atStart = false
                out.append(.code(value))
            case .strong(let children):
                appendWrapped(children, atStart: &atStart, pendingSpace: &pendingSpace, to: &out, wrap: Inline.strong)
            case .emphasis(let children):
                appendWrapped(children, atStart: &atStart, pendingSpace: &pendingSpace, to: &out, wrap: Inline.emphasis)
            case .strike(let children):
                appendWrapped(children, atStart: &atStart, pendingSpace: &pendingSpace, to: &out, wrap: Inline.strike)
            case .underline(let children):
                appendWrapped(children, atStart: &atStart, pendingSpace: &pendingSpace, to: &out, wrap: Inline.underline)
            case .link(let url, let children):
                appendWrapped(children, atStart: &atStart, pendingSpace: &pendingSpace, to: &out) { .link(url, $0) }
            }
        }
        return out
    }

    nonisolated static func appendWrapped(
        _ children: [Inline],
        atStart: inout Bool,
        pendingSpace: inout Bool,
        to out: inout [Inline],
        wrap: ([Inline]) -> Inline
    ) {
        let hadPendingSpace = !atStart && pendingSpace
        var innerStart = true
        var innerPending = false
        let normalized = normalizeInlines(children, atStart: &innerStart, pendingSpace: &innerPending)
        guard !normalized.isEmpty else { return }
        if hadPendingSpace { out.append(.text(" ")) }
        atStart = innerStart
        pendingSpace = innerPending
        out.append(wrap(normalized))
    }

    nonisolated static func renderAttributed(_ rawInlines: [Inline]) -> AttributedString? {
        var atStart = true
        var pendingSpace = false
        var normalized = normalizeInlines(rawInlines, atStart: &atStart, pendingSpace: &pendingSpace)
        while case .lineBreak = normalized.first { normalized.removeFirst() }
        while case .lineBreak = normalized.last { normalized.removeLast() }
        let built = buildAttributed(normalized)
        let plain = String(built.characters).trimmingCharacters(in: .whitespacesAndNewlines)
        return plain.isEmpty ? nil : built
    }

    nonisolated static func buildAttributed(_ nodes: [Inline]) -> AttributedString {
        var result = AttributedString()
        for node in nodes {
            switch node {
            case .text(let value):
                result.append(AttributedString(value))
            case .lineBreak:
                result.append(AttributedString("\n"))
            case .code(let value):
                var part = AttributedString(value)
                part.inlinePresentationIntent = .code
                part.font = .system(.body, design: .monospaced)
                part.backgroundColor = .secondary.opacity(0.15)
                result.append(part)
            case .strong(let children):
                var part = buildAttributed(children)
                applyIntent(.stronglyEmphasized, to: &part)
                result.append(part)
            case .emphasis(let children):
                var part = buildAttributed(children)
                applyIntent(.emphasized, to: &part)
                result.append(part)
            case .strike(let children):
                var part = buildAttributed(children)
                applyIntent(.strikethrough, to: &part)
                result.append(part)
            case .underline(let children):
                var part = buildAttributed(children)
                part.underlineStyle = .single
                result.append(part)
            case .link(let url, let children):
                var part = buildAttributed(children)
                part.link = destinationURL(for: url)
                part.foregroundColor = .accentColor
                result.append(part)
            }
        }
        return result
    }

    nonisolated static func applyIntent(_ intent: InlinePresentationIntent, to text: inout AttributedString) {
        for run in text.runs {
            let current = run.inlinePresentationIntent ?? []
            text[run.range].inlinePresentationIntent = current.union(intent)
        }
    }

    nonisolated static func hasDirectBlockChild(_ nodes: [HTMLNode]) -> Bool {
        nodes.contains { node in
            guard let tag = node.tag else { return false }
            return blockTags.contains(tag)
        }
    }

    nonisolated static func convertBlocks(_ nodes: [HTMLNode]) -> [Block] {
        var blocks: [Block] = []
        var inlineBuffer: [HTMLNode] = []

        func flushInline() {
            guard !inlineBuffer.isEmpty else { return }
            let inlines = convertInlines(inlineBuffer)
            inlineBuffer.removeAll(keepingCapacity: true)
            if let attributed = renderAttributed(inlines) {
                blocks.append(.paragraph(attributed))
            }
        }

        for node in nodes {
            guard let tag = node.tag, blockTags.contains(tag) else {
                inlineBuffer.append(node)
                continue
            }
            flushInline()

            switch tag {
            case "pre":
                let text = extractRawText(node.children)
                    .replacingOccurrences(of: #"^\r?\n|\r?\n$"#, with: "", options: .regularExpression)
                if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    blocks.append(.code(text))
                }
            case "blockquote":
                if let attributed = renderAttributed(convertInlines(node.children)) {
                    blocks.append(.quote(attributed))
                }
            case "h1", "h2", "h3", "h4", "h5", "h6":
                let level = Int(String(tag.dropFirst())) ?? 2
                if let attributed = renderAttributed(convertInlines(node.children)) {
                    blocks.append(.heading(level: level, attributed))
                }
            case "ul", "ol":
                let items = node.children.compactMap { child -> AttributedString? in
                    guard child.tag == "li" else { return nil }
                    return renderAttributed(convertInlines(child.children))
                }
                if !items.isEmpty {
                    blocks.append(.list(ordered: tag == "ol", items: items))
                }
            case "li":
                if let attributed = renderAttributed(convertInlines(node.children)) {
                    blocks.append(.list(ordered: false, items: [attributed]))
                }
            case "hr":
                blocks.append(.rule)
            default:
                if hasDirectBlockChild(node.children) {
                    blocks.append(contentsOf: convertBlocks(node.children))
                } else if let attributed = renderAttributed(convertInlines(node.children)) {
                    blocks.append(.paragraph(attributed))
                }
            }
        }

        flushInline()
        return blocks
    }

    nonisolated static func parsePlainTextBlocks(_ text: String) -> [Block] {
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        return normalized
            .components(separatedBy: "\n\n")
            .compactMap { paragraph -> Block? in
                let trimmed = paragraph.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { return nil }
                let lines = trimmed.components(separatedBy: "\n")
                var inlines: [Inline] = []
                for (index, line) in lines.enumerated() {
                    if index > 0 { inlines.append(.lineBreak) }
                    inlines.append(contentsOf: splitBareHTTPSURLs(line))
                }
                guard let attributed = renderAttributed(inlines) else { return nil }
                return .paragraph(attributed)
            }
    }

    nonisolated static func renderPlainText(_ blocks: [Block]) -> String {
        blocks.compactMap { block -> String? in
            switch block {
            case .paragraph(let attributed), .quote(let attributed), .heading(_, let attributed):
                let value = String(attributed.characters).trimmingCharacters(in: .whitespacesAndNewlines)
                return value.isEmpty ? nil : value
            case .code(let value):
                return value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : value
            case .list(_, let items):
                let joined = items
                    .map { String($0.characters).trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
                return joined.isEmpty ? nil : joined
            case .rule:
                return nil
            }
        }
        .joined(separator: "\n\n")
    }
}
