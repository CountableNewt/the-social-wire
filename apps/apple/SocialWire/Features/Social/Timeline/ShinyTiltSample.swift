import Foundation

/// Normalized light coordinates and gradient angle driving the Vivid
/// Prismatic Starlight Folio foil.
struct ShinyTiltSample: Equatable, Sendable {
    static let resting = ShinyTiltSample(x: 0.82, y: 0.16, angleDegrees: 112.0)

    /// Clamp device tilt to +/- 35 degrees around the resting hand posture.
    static let maxTiltRadians = 35.0 * .pi / 180.0

    let x: Double
    let y: Double
    let angleDegrees: Double

    static func normalized(
        roll: Double,
        pitch: Double,
        baselineRoll: Double,
        baselinePitch: Double
    ) -> ShinyTiltSample {
        let clampedRoll = min(max(roll - baselineRoll, -maxTiltRadians), maxTiltRadians) / maxTiltRadians
        let clampedPitch = min(max(pitch - baselinePitch, -maxTiltRadians), maxTiltRadians) / maxTiltRadians
        let x = 0.5 + clampedRoll * 0.42
        let y = 0.45 + clampedPitch * 0.34
        let angleDegrees = 95.0 + (x - 0.5) * 85.0 + (y - 0.5) * 35.0
        return ShinyTiltSample(x: x, y: y, angleDegrees: angleDegrees)
    }

    static func smoothed(
        previous: ShinyTiltSample,
        target: ShinyTiltSample,
        factor: Double = 0.22
    ) -> ShinyTiltSample {
        let t = min(max(factor, 0.0), 1.0)
        return ShinyTiltSample(
            x: previous.x + (target.x - previous.x) * t,
            y: previous.y + (target.y - previous.y) * t,
            angleDegrees: previous.angleDegrees + (target.angleDegrees - previous.angleDegrees) * t
        )
    }

    /// Gentle ambient curve used on devices without CoreMotion gyro (macOS, Simulator).
    static func idle(at timeInterval: TimeInterval) -> ShinyTiltSample {
        let roll = sin(timeInterval * 0.85)
        let pitch = cos(timeInterval * 0.62)
        let x = 0.5 + roll * 0.38
        let y = 0.45 + pitch * 0.30
        let angleDegrees = 95.0 + (x - 0.5) * 85.0 + (y - 0.5) * 35.0
        return ShinyTiltSample(x: x, y: y, angleDegrees: angleDegrees)
    }
}
