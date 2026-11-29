import Foundation

/// Update headings in live articles, matching web `formatLiveTimestamp` (fixed en-US locale,
/// h23 by default) so headings written from iOS and web read the same.
enum LiveTimestamp {
    enum Format: String { case time24 = "time-24", time12 = "time-12", dateTime = "date-time", iso }

    static func heading(for date: Date, format: Format, timeZone: TimeZone) -> String {
        if format == .iso {
            return date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = switch format {
        case .time12: "hh:mm a"
        case .dateTime: "yyyy-MM-dd HH:mm"
        default: "HH:mm"
        }
        return formatter.string(from: date)
    }

    /// The event's saved settings, falling back to 24-hour local time like web.
    static func settings(for event: [String: JSONValue]) -> (Format, TimeZone) {
        var format = Format.time24
        if case .string(let raw) = event["timestampFormat"], let value = Format(rawValue: raw) { format = value }
        var zone = TimeZone.current
        if case .string(let raw) = event["timeZone"], let value = TimeZone(identifier: raw) { zone = value }
        return (format, zone)
    }
}
