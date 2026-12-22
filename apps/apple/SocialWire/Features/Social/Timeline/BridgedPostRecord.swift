import Feeds
import Foundation

/// Complete untruncated post body resolved from bridged HTML extension fields:
/// Bridgy Fed (`bridgyOriginalText` + `bridgyOriginalUrl`) and Wafrn (`fullText` + `fediverseId`).
struct BridgedPostBody: Equatable, Sendable {
    let text: String
    let facets: [TimelineFacet]
}

enum BridgedPostRecord {
    nonisolated static func resolve(record: [String: JSONValue]) -> BridgedPostBody? {
        if let type = record["$type"]?.string, type != "app.bsky.feed.post" {
            return nil
        }
        // Prefer Mu-style post edits over any stale bridged original body.
        if record["updatedAt"]?.string != nil, record["originalText"]?.string != nil {
            return nil
        }
        guard let recordText = record["text"]?.string,
              recordText.hasSuffix("[…]") || recordText.hasSuffix("[...]") else {
            return nil
        }
        let originalHTML: String? =
            if let html = record["bridgyOriginalText"]?.string,
               let url = record["bridgyOriginalUrl"]?.string,
               safeHTTPSURL(url) != nil {
                html
            } else if let html = record["fullText"]?.string,
                      let url = record["fediverseId"]?.string,
                      safeHTTPSURL(url) != nil {
                html
            } else {
                nil
            }
        guard let originalHTML else { return nil }

        let prefix = stripTruncationSuffix(recordText)
        guard !prefix.isEmpty else { return nil }

        let prefixBytes = prefix.utf8.count
        let preservedPreviewFacets = PostManagementClient.timelineFacets(record["facets"])
            .filter { $0.byteEnd <= prefixBytes }

        let extracted = extract(from: originalHTML, prefixBytes: prefixBytes, preservedPreviewFacets: preservedPreviewFacets)
        let text = extracted.text
        if text.hasPrefix(prefix), text.count > prefix.count {
            return BridgedPostBody(text: text, facets: extracted.continuationFacets)
        }
        let compared = stripAskHeader(
            preview: normalizeComparison(prefix),
            full: normalizeComparison(text)
        )
        if !compared.preview.isEmpty,
           compared.full.hasPrefix(compared.preview),
           compared.full.count > compared.preview.count {
            return BridgedPostBody(text: text, facets: extracted.allHTMLFacets)
        }
        return nil
    }
}

private extension BridgedPostRecord {
    struct Extraction {
        let text: String
        let allHTMLFacets: [TimelineFacet]
        let continuationFacets: [TimelineFacet]
    }

    nonisolated static let skippedContainerTags: Set<String> = [
        "script", "style", "iframe", "object", "template", "svg", "math",
    ]

    nonisolated static let blockTags: Set<String> = [
        "p", "blockquote", "div", "li", "pre", "h1", "h2", "h3", "h4", "h5", "h6",
    ]

    nonisolated static let voidTags: Set<String> = [
        "area", "base", "br", "col", "embed", "hr", "img", "input",
        "link", "meta", "param", "source", "track", "wbr",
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
    ]

    nonisolated static func stripTruncationSuffix(_ text: String) -> String {
        text.replacingOccurrences(of: #"\s*\[(?:…|\.\.\.)\]$"#, with: "", options: .regularExpression)
    }

    nonisolated static func normalizeComparison(_ text: String) -> String {
        text
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    nonisolated static func stripAskHeader(preview: String, full: String) -> (preview: String, full: String) {
        guard let previewRegex = try? NSRegularExpression(pattern: #"^[^\n]+?\basked:\s+"#, options: [.caseInsensitive]),
              let fullRegex = try? NSRegularExpression(pattern: #"^[^\n]+?\basked\s+"#, options: [.caseInsensitive]),
              let previewMatch = previewRegex.firstMatch(in: preview, range: NSRange(preview.startIndex..<preview.endIndex, in: preview)),
              let fullMatch = fullRegex.firstMatch(in: full, range: NSRange(full.startIndex..<full.endIndex, in: full)),
              let previewRange = Range(previewMatch.range, in: preview),
              let fullRange = Range(fullMatch.range, in: full) else {
            return (preview, full)
        }
        return (String(preview[previewRange.upperBound...]), String(full[fullRange.upperBound...]))
    }

    nonisolated static func safeHTTPSURL(_ raw: String) -> String? {
        guard let components = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              components.scheme?.lowercased() == "https",
              components.user == nil,
              components.password == nil,
              components.host?.isEmpty == false,
              let url = components.url else {
            return nil
        }
        return url.absoluteString
    }

    nonisolated static func decodeEntities(_ input: String) -> String {
        guard input.contains("&"),
              let regex = try? NSRegularExpression(pattern: #"&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));"#) else {
            return input
        }
        let matches = regex.matches(in: input, range: NSRange(input.startIndex..<input.endIndex, in: input))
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

    nonisolated static func attribute(_ name: String, in rawAttrs: String) -> String? {
        guard let regex = try? NSRegularExpression(
            pattern: #"\b\#(name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))"#,
            options: [.caseInsensitive]
        ) else { return nil }
        let range = NSRange(rawAttrs.startIndex..<rawAttrs.endIndex, in: rawAttrs)
        guard let match = regex.firstMatch(in: rawAttrs, range: range) else { return nil }
        for group in 1...3 {
            if let capture = Range(match.range(at: group), in: rawAttrs) {
                return decodeEntities(String(rawAttrs[capture]))
            }
        }
        return nil
    }

    nonisolated static func isHiddenElement(rawAttrs: String) -> Bool {
        if rawAttrs.range(of: #"(?:^|\s)hidden(?:\s*=|\s|$)"#, options: [.regularExpression, .caseInsensitive]) != nil {
            return true
        }
        if let classValue = attribute("class", in: rawAttrs) {
            let classes = classValue.split(whereSeparator: \.isWhitespace).map { $0.lowercased() }
            if classes.contains("invisible") { return true }
        }
        return false
    }

    nonisolated static func extract(
        from html: String,
        prefixBytes: Int,
        preservedPreviewFacets: [TimelineFacet]
    ) -> Extraction {
        guard let regex = try? NSRegularExpression(
            pattern: #"<!--[\s\S]*?-->|</?([a-zA-Z][a-zA-Z0-9]*)([^<>]*?)(/?)>"#
        ) else {
            return Extraction(text: decodeEntities(html).trimmingCharacters(in: .whitespacesAndNewlines),
                              allHTMLFacets: [], continuationFacets: preservedPreviewFacets)
        }

        var text = ""
        var bytes = 0
        var allHTMLFacets: [TimelineFacet] = []
        var continuationFacets = preservedPreviewFacets

        func append(_ value: String) {
            guard !value.isEmpty else { return }
            if value.allSatisfy({ $0 == " " || $0 == "\t" || $0 == "\r" || $0 == "\n" }),
               text.isEmpty || text.hasSuffix("\n") {
                return
            }
            text += value
            bytes += value.utf8.count
        }

        func trimTrailingInlineSpace() {
            while let last = text.last, last == " " || last == "\t" {
                text.removeLast()
                bytes -= 1
            }
        }

        func paragraph() {
            trimTrailingInlineSpace()
            if !text.isEmpty, !text.hasSuffix("\n\n") {
                append(text.hasSuffix("\n") ? "\n" : "\n\n")
            }
        }

        var skippedStack: [String] = []
        var linkStack: [(href: String?, byteStart: Int)] = []
        var cursor = html.startIndex

        let matches = regex.matches(in: html, range: NSRange(html.startIndex..<html.endIndex, in: html))
        for match in matches {
            guard let whole = Range(match.range, in: html) else { continue }
            if skippedStack.isEmpty, whole.lowerBound > cursor {
                append(decodeEntities(String(html[cursor..<whole.lowerBound])))
            }
            cursor = whole.upperBound

            guard let tagRange = Range(match.range(at: 1), in: html) else { continue }
            let tag = String(html[tagRange]).lowercased()
            let isClosing = html[whole].hasPrefix("</")
            let isSelfClosing = (Range(match.range(at: 3), in: html).map { !html[$0].isEmpty } ?? false) || voidTags.contains(tag)
            let attrs = Range(match.range(at: 2), in: html).map { String(html[$0]) } ?? ""

            if let skipped = skippedStack.last {
                if tag == skipped {
                    if isClosing {
                        skippedStack.removeLast()
                    } else if !isSelfClosing {
                        skippedStack.append(tag)
                    }
                }
                continue
            }

            if !isClosing, skippedContainerTags.contains(tag) || isHiddenElement(rawAttrs: attrs) {
                if !isSelfClosing { skippedStack.append(tag) }
                continue
            }

            if tag == "br" {
                if !isClosing {
                    trimTrailingInlineSpace()
                    append("\n")
                }
                continue
            }

            if blockTags.contains(tag) {
                paragraph()
                continue
            }

            if tag == "a" {
                if isClosing {
                    if let open = linkStack.popLast(),
                       let uri = open.href,
                       bytes > open.byteStart {
                        let facet = TimelineFacet(byteStart: open.byteStart, byteEnd: bytes, features: [.link(uri: uri)])
                        allHTMLFacets.append(facet)
                        if open.byteStart >= prefixBytes {
                            continuationFacets.append(facet)
                        }
                    }
                } else if !isSelfClosing {
                    let href = attribute("href", in: attrs).flatMap(safeHTTPSURL)
                    linkStack.append((href: href, byteStart: bytes))
                }
            }
        }

        if skippedStack.isEmpty, cursor < html.endIndex {
            append(decodeEntities(String(html[cursor...])))
        }

        while let last = text.last, last.isWhitespace || last.isNewline {
            text.removeLast()
        }
        return Extraction(text: text, allHTMLFacets: allHTMLFacets, continuationFacets: continuationFacets)
    }
}
