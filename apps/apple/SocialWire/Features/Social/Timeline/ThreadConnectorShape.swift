import SwiftUI

/// Each row draws to its own edges so lazy loading never needs a neighboring avatar's geometry.
struct ThreadConnectorShape: Shape {
    let avatarFrame: CGRect
    let connectsAbove: Bool
    let connectsBelow: Bool

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let x = avatarFrame.midX
        if connectsAbove, avatarFrame.minY > rect.minY {
            path.move(to: CGPoint(x: x, y: rect.minY))
            path.addLine(to: CGPoint(x: x, y: avatarFrame.minY))
        }
        if connectsBelow, avatarFrame.maxY < rect.maxY {
            path.move(to: CGPoint(x: x, y: avatarFrame.maxY))
            path.addLine(to: CGPoint(x: x, y: rect.maxY))
        }
        return path
    }
}
