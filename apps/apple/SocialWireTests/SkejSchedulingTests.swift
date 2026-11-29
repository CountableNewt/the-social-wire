import Foundation
import Testing
@testable import SocialWire

@Suite("Skej Scheduling")
struct SkejSchedulingTests {
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    private func date(_ value: String) -> Date { SkejScheduleTime.parse(value)! }

    @Test("Schedules land on quarter hours at least a minute ahead")
    func quarterHourRules() throws {
        let now = date("2026-11-25T10:14:30Z")
        #expect(SkejScheduleTime.nextSlot(after: now, calendar: calendar) == date("2026-11-25T10:30:00Z"))
        #expect(SkejScheduleTime.nextSlot(after: date("2026-11-25T10:10:00Z"), calendar: calendar) == date("2026-11-25T10:15:00Z"))
        #expect(SkejScheduleTime.snapped(date("2026-11-25T12:44:00Z"), now: now, calendar: calendar) == date("2026-11-25T12:30:00Z"))
        #expect(SkejScheduleTime.isQuarterHour(date("2026-11-25T12:45:00Z"), calendar: calendar))
        #expect(!SkejScheduleTime.isQuarterHour(date("2026-11-25T12:40:00Z"), calendar: calendar))
        #expect(throws: SkejSchedulingError.tooSoon) { try SkejScheduleTime.validate(now, now: now) }
    }

    @Test("Skej's reauthorization code means the account must connect scheduling")
    func errorMapping() {
        #expect(SkejSchedulingError.from(code: "AccountNeedsReauth", status: 401) == .needsConnection)
        #expect(SkejSchedulingError.from(code: "account_needs_reauth", status: 401) == .needsConnection)
        #expect(SkejSchedulingError.from(code: "Unavailable", status: 502) == .unavailable(code: "Unavailable", status: 502))
    }

    @Test("Schedule summaries must belong to the viewer")
    func summaryValidation() throws {
        let json = Data(#"""
        {"rkey":"3abc","did":"did:plc:me","scheduleUri":"at://did:plc:me/at.skej.schedule/3abc",
         "scheduledAt":"2026-11-26T09:15:00.000Z","status":"scheduled","attempts":0,
         "record":{"recordType":"app.bsky.feed.post","posts":[{"text":"Hello"}]}}
        """#.utf8)
        let summary = try JSONDecoder().decode(SkejScheduleSummary.self, from: json)
        #expect(summary.isValid(for: "did:plc:me"))
        #expect(!summary.isValid(for: "did:plc:someone-else"))
        #expect(summary.previewText == "Hello")
        #expect(summary.status.isEditable)
        #expect(!SkejScheduleStatus.publishing.isEditable)
    }

    @Test("Facets use UTF-8 byte offsets")
    func facetByteRanges() throws {
        let facets = PostFacetEncoder.facets(for: "café #news https://example.com")
        #expect(facets.count == 2)
        let ranges = facets.compactMap { facet -> (Double, Double)? in
            guard case .object(let object) = facet, case .object(let index) = object["index"],
                  case .number(let start) = index["byteStart"], case .number(let end) = index["byteEnd"] else { return nil }
            return (start, end)
        }.sorted { $0.0 < $1.0 }
        #expect(ranges.first?.0 == 6 && ranges.first?.1 == 11)
        #expect(ranges.last?.0 == 12 && ranges.last?.1 == 31)
    }
}
