import Feeds
import Foundation
import Testing
@testable import SocialWire

@Suite("Shiny post folio detection and gyro tilt")
struct ShinyPostLabelTests {
    private func snapshot(
        subscribed: Bool = true,
        visibility: String? = nil
    ) throws -> SocialModerationSnapshot {
        var prefs: [[String: Any]] = [
            ["$type": "app.bsky.actor.defs#adultContentPref", "enabled": true],
        ]
        if let visibility {
            prefs.append([
                "$type": "app.bsky.actor.defs#contentLabelPref",
                "label": ShinyPostLabel.value,
                "labelerDid": ShinyPostLabel.labelerDID,
                "visibility": visibility,
            ])
        }
        let definitions: [String: Any] = ["views": [[
            "creator": ["did": ShinyPostLabel.labelerDID],
            "policies": ["labelValueDefinitions": [[
                "identifier": ShinyPostLabel.value,
                "defaultSetting": "warn",
                "blurs": "none",
                "severity": "inform",
            ]]],
        ]]]
        return try SocialModerationSnapshot(
            preferencesData: JSONSerialization.data(withJSONObject: ["preferences": prefs]),
            activeLabelers: subscribed ? [ShinyPostLabel.labelerDID] : [],
            labelerData: subscribed ? [JSONSerialization.data(withJSONObject: definitions)] : []
        )
    }

    @Test("Detects active Shiny Posts! label when subscribed and visible")
    func activeShinyLabel() throws {
        let shiny = TimelineLabel(source: ShinyPostLabel.labelerDID, value: ShinyPostLabel.value)
        let policy = try snapshot()
        #expect(ShinyPostLabel.activeLabel(in: [shiny], moderation: policy) == shiny)
        #expect(ShinyPostLabel.activeLabel(in: [shiny], moderation: nil) == shiny)
    }

    @Test("Rejects negated, unsubscribed, ignored, hidden, or foreign shiny labels")
    func rejectsInactiveShinyLabels() throws {
        let shiny = TimelineLabel(source: ShinyPostLabel.labelerDID, value: ShinyPostLabel.value)
        let negation = TimelineLabel(source: ShinyPostLabel.labelerDID, value: ShinyPostLabel.value, isNegation: true)
        let foreign = TimelineLabel(source: "did:plc:other", value: ShinyPostLabel.value)

        #expect(ShinyPostLabel.activeLabel(in: [shiny, negation], moderation: try snapshot()) == nil)
        #expect(ShinyPostLabel.activeLabel(in: [foreign], moderation: try snapshot()) == nil)
        #expect(ShinyPostLabel.activeLabel(in: [shiny], moderation: try snapshot(subscribed: false)) == nil)
        #expect(ShinyPostLabel.activeLabel(in: [shiny], moderation: try snapshot(visibility: "ignore")) == nil)
        #expect(ShinyPostLabel.activeLabel(in: [shiny], moderation: try snapshot(visibility: "hide")) == nil)
    }

    @Test("Normalizes and clamps gyro pitch and roll around the resting posture")
    func tiltNormalizationAndClamping() {
        let neutral = ShinyTiltSample.normalized(roll: 0.2, pitch: 0.5, baselineRoll: 0.2, baselinePitch: 0.5)
        #expect(abs(neutral.x - 0.5) < 0.0001)
        #expect(abs(neutral.y - 0.45) < 0.0001)

        let farRight = ShinyTiltSample.normalized(roll: 2.5, pitch: -2.5, baselineRoll: 0, baselinePitch: 0)
        #expect(abs(farRight.x - 0.92) < 0.0001)
        #expect(abs(farRight.y - 0.11) < 0.0001)

        let smoothed = ShinyTiltSample.smoothed(previous: neutral, target: farRight, factor: 0.5)
        #expect(smoothed.x > neutral.x && smoothed.x < farRight.x)
        #expect(smoothed.y < neutral.y && smoothed.y > farRight.y)
    }

    @MainActor @Test("Reference-counts subscribers and captures the initial resting posture")
    func monitorLifecycle() {
        let monitor = ShinyPostTiltMonitor()
        monitor.beginObserving()
        monitor.beginObserving()
        #expect(monitor.activeSubscriberCount == 2)

        monitor.ingest(roll: 0.3, pitch: 0.6)
        let afterBaseline = monitor.sample
        monitor.ingest(roll: 0.9, pitch: 0.6)
        #expect(monitor.sample.x > afterBaseline.x)

        monitor.endObserving()
        #expect(monitor.activeSubscriberCount == 1)
        monitor.endObserving()
        #expect(monitor.activeSubscriberCount == 0)
        #expect(monitor.sample == .resting)
    }
}
