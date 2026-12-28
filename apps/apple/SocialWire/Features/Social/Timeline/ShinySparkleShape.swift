import SwiftUI

/// Crisp 4-point star used for Shiny Posts! folio header and corner sparkles.
struct ShinySparkleShape: Shape {
    func path(in rect: CGRect) -> Path {
        let midX = rect.midX
        let midY = rect.midY
        let innerX = rect.width * 0.088
        let innerY = rect.height * 0.088

        var path = Path()
        path.move(to: CGPoint(x: midX, y: rect.minY))
        path.addLine(to: CGPoint(x: midX + innerX, y: midY - innerY))
        path.addLine(to: CGPoint(x: rect.maxX, y: midY))
        path.addLine(to: CGPoint(x: midX + innerX, y: midY + innerY))
        path.addLine(to: CGPoint(x: midX, y: rect.maxY))
        path.addLine(to: CGPoint(x: midX - innerX, y: midY + innerY))
        path.addLine(to: CGPoint(x: rect.minX, y: midY))
        path.addLine(to: CGPoint(x: midX - innerX, y: midY - innerY))
        path.closeSubpath()
        return path
    }
}
