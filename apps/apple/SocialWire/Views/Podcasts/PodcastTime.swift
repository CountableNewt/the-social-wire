import Foundation

enum PodcastTime {
    /// h:mm:ss or m:ss.
    static func format(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds >= 0 else { return "0:00" }
        let whole = Int(seconds)
        let hours = whole / 3600, minutes = (whole % 3600) / 60, rest = whole % 60
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, rest) : String(format: "%d:%02d", minutes, rest)
    }

    /// Parses h:mm:ss, m:ss or plain seconds.
    static func parse(_ text: String) -> Double? {
        let parts = text.trimmingCharacters(in: .whitespaces).split(separator: ":").map(String.init)
        guard (1...3).contains(parts.count), let last = Double(parts.last!), last >= 0 else { return nil }
        if parts.count == 1 { return last }
        guard last < 60 else { return nil }
        let whole = parts.dropLast().compactMap(Int.init)
        guard whole.count == parts.count - 1, whole.allSatisfy({ $0 >= 0 }) else { return nil }
        if whole.count == 2, whole[1] >= 60 { return nil }
        return whole.reduce(0) { $0 * 60 + Double($1) } * 60 + last
    }

    /// Plain text from show-notes HTML for compact previews.
    static func plainNotes(_ html: String) -> String {
        guard let data = html.data(using: .utf8),
              let attributed = try? NSAttributedString(data: data, options: [.documentType: NSAttributedString.DocumentType.html, .characterEncoding: String.Encoding.utf8.rawValue], documentAttributes: nil)
        else { return html.replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression) }
        return attributed.string.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
