import Feeds
import Foundation

enum EmbeddedLinkText {
    static func removingLink(to url: URL?, from text: String, facets: [TimelineFacet]) -> (text: String, facets: [TimelineFacet]) {
        guard let url else { return (text, facets) }
        let bytes = Array(text.utf8)
        let ranges = facets.compactMap { facet -> Range<Int>? in
            guard facet.byteStart >= 0, facet.byteEnd > facet.byteStart, facet.byteEnd <= bytes.count,
                  String.Index(text.utf8.index(text.utf8.startIndex, offsetBy: facet.byteStart), within: text) != nil,
                  String.Index(text.utf8.index(text.utf8.startIndex, offsetBy: facet.byteEnd), within: text) != nil,
                  facet.features.contains(where: {
                      if case .link(let uri) = $0 { return URL(string: uri) == url }
                      return false
                  }) else { return nil }
            return facet.byteStart..<facet.byteEnd
        }.sorted { $0.lowerBound < $1.lowerBound }

        guard !ranges.isEmpty else { return (text, facets) }
        var merged: [Range<Int>] = []
        for range in ranges {
            if let last = merged.last, range.lowerBound <= last.upperBound {
                merged[merged.count - 1] = last.lowerBound..<max(last.upperBound, range.upperBound)
            } else {
                merged.append(range)
            }
        }

        // Remove whitespace surrounding a trailing link so a link-only post doesn't leave a blank paragraph.
        if let last = merged.last, bytes[last.upperBound...].allSatisfy({ [9, 10, 13, 32].contains($0) }) {
            var start = last.lowerBound
            while start > 0, [9, 10, 13, 32].contains(bytes[start - 1]),
                  merged.count == 1 || start > merged[merged.count - 2].upperBound {
                start -= 1
            }
            merged[merged.count - 1] = start..<bytes.count
        }

        var output: [UInt8] = []
        var cursor = 0
        for range in merged {
            output.append(contentsOf: bytes[cursor..<range.lowerBound])
            cursor = range.upperBound
        }
        output.append(contentsOf: bytes[cursor...])
        guard let rendered = String(bytes: output, encoding: .utf8) else { return (text, facets) }
        let remaining = facets.compactMap { facet -> TimelineFacet? in
            guard facet.byteStart >= 0, facet.byteEnd <= bytes.count, facet.byteEnd >= facet.byteStart,
                  !merged.contains(where: { $0.lowerBound < facet.byteEnd && facet.byteStart < $0.upperBound }) else { return nil }
            let shift = merged.filter { $0.upperBound <= facet.byteStart }.reduce(0) { $0 + $1.count }
            return TimelineFacet(byteStart: facet.byteStart - shift, byteEnd: facet.byteEnd - shift, features: facet.features)
        }
        return (rendered, remaining)
    }
}
