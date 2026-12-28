import SwiftUI

struct ShinyCornerSparklesView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isTwinkling = false

    private static let cyan = Color(red: 56 / 255, green: 189 / 255, blue: 248 / 255)
    private static let gold = Color(red: 251 / 255, green: 191 / 255, blue: 36 / 255)

    var body: some View {
        HStack(spacing: 2.5) {
            ShinySparkleShape()
                .fill(Self.cyan)
                .frame(width: 10, height: 10)
                .scaleEffect(reduceMotion ? 1.0 : (isTwinkling ? 1.16 : 0.78))
                .opacity(reduceMotion ? 0.92 : (isTwinkling ? 1.0 : 0.48))
                .animation(
                    reduceMotion ? nil : .easeInOut(duration: 1.4).repeatForever(autoreverses: true).delay(0.45),
                    value: isTwinkling
                )

            ShinySparkleShape()
                .fill(Self.gold)
                .frame(width: 8, height: 8)
                .offset(y: 2.5)
                .scaleEffect(reduceMotion ? 1.0 : (isTwinkling ? 1.16 : 0.78))
                .opacity(reduceMotion ? 0.92 : (isTwinkling ? 1.0 : 0.48))
                .animation(
                    reduceMotion ? nil : .easeInOut(duration: 1.4).repeatForever(autoreverses: true).delay(0.95),
                    value: isTwinkling
                )
        }
        .accessibilityHidden(true)
        .onAppear {
            if !reduceMotion {
                isTwinkling = true
            }
        }
        .onChange(of: reduceMotion) { _, reduced in
            isTwinkling = !reduced
        }
    }
}
