import CoreGraphics

/// A snapshot of the scene's reserved regions. Empty on devices and OS versions without them.
struct ReservedRegionLayout: Equatable, Sendable {
    /// The fold on an open iPhone Duo; content should not straddle it.
    var division: CGRect?
    /// Hardware such as the camera that covers part of the display.
    var occlusions: [CGRect] = []
}
