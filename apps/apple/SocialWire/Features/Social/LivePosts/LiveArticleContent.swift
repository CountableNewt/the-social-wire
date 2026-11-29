import Foundation

/// Appends one timestamped update to a standard.site document's native `content`, matching web
/// `appendLiveArticleContent`. Existing provider content is extended, never rewritten.
enum LiveArticleContent {
    static func append(host: LiveArticleHost, previous: [String: JSONValue]?, heading: String, text: String,
                       media: PreparedLiveMedia?, authorDID: String) throws -> [String: JSONValue] {
        var addition = try baseAddition(host: host, heading: heading, text: text)
        if let media { try attach(media, host: host, to: &addition, authorDID: authorDID) }
        guard let previous else { return addition }
        guard previous["$type"] == addition["$type"] else { throw LivePostError.articleFormatChanged }
        switch host {
        case .markpub, .unknown:
            guard case .object(var old) = previous["text"], case .string(let markdown) = old["markdown"], old["textBlob"] == nil,
                  case .object(let new) = addition["text"], case .string(let appended) = new["markdown"] else {
                throw LivePostError.articleNotAppendable
            }
            old["markdown"] = .string("\(markdown)\n\n\(appended)")
            var result = previous
            result["text"] = .object(old)
            return result
        case .leaflet:
            guard previous["blobPages"] == nil, case .array(var pages) = previous["pages"],
                  case .object(var last) = pages.last, last["$type"] == .string("pub.leaflet.pages.linearDocument"),
                  case .array(let blocks) = last["blocks"],
                  case .array(let newPages) = addition["pages"], case .object(let newPage) = newPages.first,
                  case .array(let newBlocks) = newPage["blocks"] else { throw LivePostError.articleNotAppendable }
            last["blocks"] = .array(blocks + newBlocks)
            pages[pages.count - 1] = .object(last)
            var result = previous
            result["pages"] = .array(pages)
            return result
        case .offprint, .pckt:
            guard previous["blob"] == nil, case .array(let items) = previous["items"],
                  case .array(let newItems) = addition["items"] else { throw LivePostError.articleNotAppendable }
            var result = previous
            result["items"] = .array(items + newItems)
            return result
        }
    }

    /// Web escapes Markdown punctuation so updates stay literal text.
    static func escapeMarkdown(_ value: String) -> String {
        let special = Set(#"\`*_{}[]()#+!<>|~&=.-"#)
        return value.reduce(into: "") { result, character in
            if special.contains(character) { result.append("\\") }
            result.append(character)
        }
    }

    private static func baseAddition(host: LiveArticleHost, heading: String, text: String) throws -> [String: JSONValue] {
        switch host {
        case .markpub, .unknown:
            return ["$type": .string("at.markpub.markdown"), "flavor": .string("gfm"),
                    "text": .object(["$type": .string("at.markpub.text"), "markdown": .string("## \(heading)\n\n\(escapeMarkdown(text))")])]
        case .leaflet:
            return ["$type": .string("pub.leaflet.content"), "pages": .array([.object([
                "$type": .string("pub.leaflet.pages.linearDocument"),
                "blocks": .array([
                    leafletBlock(["$type": .string("pub.leaflet.blocks.header"), "level": .number(2), "plaintext": .string(heading)]),
                    leafletBlock(["$type": .string("pub.leaflet.blocks.text"), "plaintext": .string(text)]),
                ]),
            ])])]
        case .offprint, .pckt:
            let namespace = host == .offprint ? "app.offprint.block" : "blog.pckt.block"
            return ["$type": .string(host == .offprint ? "app.offprint.content" : "blog.pckt.content"), "items": .array([
                .object(["$type": .string("\(namespace).heading"), "level": .number(2), "plaintext": .string(heading)]),
                .object(["$type": .string("\(namespace).text"), "plaintext": .string(text)]),
            ])]
        }
    }

    private static func attach(_ media: PreparedLiveMedia, host: LiveArticleHost, to addition: inout [String: JSONValue], authorDID: String) throws {
        func blobURL(_ blob: JSONValue) throws -> String {
            guard let pds = media.pdsURL, pds.hasPrefix("https://"), let cid = media.blobCID(blob) else { throw LivePostError.articleNotAppendable }
            var components = URLComponents(string: "\(pds)/xrpc/com.atproto.sync.getBlob")
            components?.queryItems = [URLQueryItem(name: "did", value: authorDID), URLQueryItem(name: "cid", value: cid)]
            guard let url = components?.url?.absoluteString else { throw LivePostError.articleNotAppendable }
            return url
        }
        switch host {
        case .markpub, .unknown:
            var blocks = try media.images.map { "![\(escapeMarkdown($0.alt))](\(try blobURL($0.blob)))" }
            if let gif = media.gif { blocks.append("![\(escapeMarkdown(gif.alt))](\(gif.url.replacingOccurrences(of: ")", with: "%29")))") }
            guard !blocks.isEmpty, case .object(var text) = addition["text"], case .string(let markdown) = text["markdown"] else { return }
            text["markdown"] = .string("\(markdown)\n\n\(blocks.joined(separator: "\n\n"))")
            addition["text"] = .object(text)
        case .leaflet, .offprint, .pckt:
            let namespace = host == .leaflet ? "pub.leaflet.blocks" : host == .offprint ? "app.offprint.block" : "blog.pckt.block"
            var blocks: [JSONValue] = media.images.map { image in
                let ratio: JSONValue = .object(["width": .number(Double(image.aspectRatio.width)), "height": .number(Double(image.aspectRatio.height))])
                if host == .pckt {
                    let link = media.blobCID(image.blob) ?? ""
                    return .object(["$type": .string("\(namespace).image"), "attrs": .object([
                        "src": .string("blob:\(link)"), "blob": image.blob, "alt": .string(image.alt),
                        "align": .string("center"), "aspectRatio": ratio,
                    ])])
                }
                var block: [String: JSONValue] = ["$type": .string("\(namespace).image"), "image": image.blob, "alt": .string(image.alt), "aspectRatio": ratio]
                if host == .offprint { block["width"] = .string("100%"); block["alignment"] = .string("center") }
                return .object(block)
            }
            if let gif = media.gif {
                var embed: [String: JSONValue] = ["$type": .string("\(namespace).\(host == .offprint ? "webEmbed" : "website")"),
                                                  (host == .offprint ? "href" : "src"): .string(gif.url),
                                                  "title": .string(gif.alt.isEmpty ? "GIF" : gif.alt)]
                if host == .offprint { embed["width"] = .string("100%"); embed["alignment"] = .string("center") }
                blocks.append(.object(embed))
            }
            if host == .leaflet {
                guard case .array(var pages) = addition["pages"], case .object(var page) = pages.first,
                      case .array(let existing) = page["blocks"] else { return }
                page["blocks"] = .array(existing + blocks.map { block in
                    guard case .object(let object) = block else { return block }
                    return leafletBlock(object)
                })
                pages[0] = .object(page)
                addition["pages"] = .array(pages)
            } else if case .array(let items) = addition["items"] {
                addition["items"] = .array(items + blocks)
            }
        }
    }

    private static func leafletBlock(_ block: [String: JSONValue]) -> JSONValue {
        .object(["$type": .string("pub.leaflet.pages.linearDocument#block"), "block": .object(block)])
    }
}
