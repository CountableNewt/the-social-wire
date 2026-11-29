import Foundation

/// Social Wire schedules on quarter hours (:00, :15, :30, :45), at least a minute ahead.
enum SkejScheduleTime {
    static func parse(_ value: String) -> Date? {
        if let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value) { return date }
        return try? Date.ISO8601FormatStyle().parse(value)
    }

    static func string(_ date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    static func isQuarterHour(_ date: Date, calendar: Calendar = .current) -> Bool {
        let parts = calendar.dateComponents([.minute, .second, .nanosecond], from: date)
        return (parts.minute ?? 1) % 15 == 0 && parts.second == 0 && (parts.nanosecond ?? 0) < 1_000_000
    }

    /// The next quarter hour at least one minute after `now`.
    static func nextSlot(after now: Date = .now, calendar: Calendar = .current) -> Date {
        let earliest = now.addingTimeInterval(60)
        var parts = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: earliest)
        let minute = parts.minute ?? 0
        let rounded = Int((Double(minute) / 15).rounded(.up)) * 15
        parts.minute = rounded
        var date = calendar.date(from: parts) ?? earliest
        if date < earliest { date = date.addingTimeInterval(15 * 60) }
        return date
    }

    /// Rounds a picked time onto the quarter-hour grid without moving it into the past.
    static func snapped(_ date: Date, now: Date = .now, calendar: Calendar = .current) -> Date {
        var parts = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        parts.minute = ((parts.minute ?? 0) / 15) * 15
        let snapped = calendar.date(from: parts) ?? date
        return snapped < now.addingTimeInterval(60) ? nextSlot(after: now, calendar: calendar) : snapped
    }

    static func validate(_ date: Date, now: Date = .now) throws -> String {
        guard date >= now.addingTimeInterval(60) else { throw SkejSchedulingError.tooSoon }
        guard isQuarterHour(date) else { throw SkejSchedulingError.notQuarterHour }
        return string(date)
    }
}
