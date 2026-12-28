import Feeds
import SwiftUI

/// Vivid Prismatic Starlight Folio wrapper for posts carrying the Shiny Posts!
/// label. Uses CoreMotion device tilt on iOS and falls back gracefully to a
/// subtle idle shimmer on macOS/Simulator or a static frame under Reduce Motion.
struct ShinyPostFolioView<Content: View>: View {
    let post: TimelinePost
    let shinyLabel: TimelineLabel
    @ViewBuilder let content: () -> Content

    @Environment(AppServices.self) private var services
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var isShowingLabels = false
    @State private var isHeaderTwinkling = false
    @State private var isObservingTilt = false

    private let tiltMonitor = ShinyPostTiltMonitor.shared

    private static var cyan: Color { Color(red: 56 / 255, green: 189 / 255, blue: 248 / 255) }
    private static var violet: Color { Color(red: 167 / 255, green: 139 / 255, blue: 250 / 255) }
    private static var pink: Color { Color(red: 244 / 255, green: 114 / 255, blue: 182 / 255) }
    private static var amber: Color { Color(red: 251 / 255, green: 191 / 255, blue: 36 / 255) }
    private static var emerald: Color { Color(red: 52 / 255, green: 211 / 255, blue: 153 / 255) }

    private var sheetBackground: Color {
        #if os(macOS)
        Color(nsColor: .controlBackgroundColor)
        #else
        Color(.systemBackground)
        #endif
    }

    private var labelTitle: String {
        services.accountBadgeProfiles.displayName(for: shinyLabel.value, from: shinyLabel.source)
    }

    private var labelerName: String {
        services.accountBadgeProfiles.profile(for: shinyLabel.source)?.displayName ?? "Shiny Posts!"
    }

    private var allBadges: [AccountBadgeItem] {
        var seen = Set<String>()
        return (post.labels + post.author.labels).compactMap {
            guard $0.value != "bot", !$0.isNegation,
                  services.moderation.snapshot?.showsBadge(source: $0.source, value: $0.value) != false else { return nil }
            guard seen.insert($0.id).inserted else { return nil }
            return AccountBadgeItem(id: "label:\($0.id)", title: $0.value, sourceDID: $0.source)
        }
    }

    var body: some View {
        Group {
            if reduceMotion {
                folioBody(sample: .resting, sheenPhase: nil)
            } else if tiltMonitor.isUsingLiveGyro {
                folioBody(sample: tiltMonitor.sample, sheenPhase: tiltMonitor.sample.x)
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { timeline in
                    let t = timeline.date.timeIntervalSinceReferenceDate
                    let sweepCycle = (t.truncatingRemainder(dividingBy: 5.8)) / 5.8
                    let sheenPhase: Double? = sweepCycle >= 0.56 && sweepCycle <= 0.86
                        ? (sweepCycle - 0.56) / 0.30
                        : nil
                    folioBody(sample: .idle(at: t), sheenPhase: sheenPhase)
                }
            }
        }
        .onAppear {
            updateTiltSubscription()
            if !reduceMotion {
                isHeaderTwinkling = true
            }
        }
        .onDisappear {
            stopTiltSubscription()
        }
        .onChange(of: reduceMotion) { _, reduced in
            isHeaderTwinkling = !reduced
            updateTiltSubscription()
        }
        .task(id: shinyLabel.source) {
            await services.accountBadgeProfiles.load(did: shinyLabel.source)
        }
        .sheet(isPresented: $isShowingLabels) {
            AccountLabelsSheet(
                accountName: post.author.displayName ?? post.author.handle,
                badges: allBadges,
                profileStore: services.accountBadgeProfiles
            )
        }
    }

    private func updateTiltSubscription() {
        if reduceMotion {
            stopTiltSubscription()
        } else if !isObservingTilt {
            isObservingTilt = true
            tiltMonitor.beginObserving()
        }
    }

    private func stopTiltSubscription() {
        guard isObservingTilt else { return }
        isObservingTilt = false
        tiltMonitor.endObserving()
    }

    private func folioBody(sample: ShinyTiltSample, sheenPhase: Double?) -> some View {
        let radians = sample.angleDegrees * .pi / 180.0
        let dx = cos(radians) * 0.5
        let dy = sin(radians) * 0.5
        let rimStart = UnitPoint(x: 0.5 - dx, y: 0.5 - dy)
        let rimEnd = UnitPoint(x: 0.5 + dx, y: 0.5 + dy)

        return VStack(alignment: .leading, spacing: 6) {
            headerBar

            content()
                .padding(14)
                .background {
                    ZStack {
                        sheetBackground
                        RadialGradient(
                            colors: [Self.cyan.opacity(0.11), .clear],
                            center: UnitPoint(x: sample.x, y: sample.y),
                            startRadius: 4,
                            endRadius: 210
                        )
                    }
                }
                .clipShape(.rect(cornerRadius: 16, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(.primary.opacity(colorScheme == .dark ? 0.12 : 0.08), lineWidth: 0.75)
                }
                .shadow(color: .black.opacity(colorScheme == .dark ? 0.24 : 0.07), radius: 6, y: 2)
        }
        .padding(6)
        .background {
            ZStack {
                sheetBackground
                LinearGradient(
                    colors: [
                        Self.cyan.opacity(colorScheme == .dark ? 0.29 : 0.24),
                        Self.violet.opacity(colorScheme == .dark ? 0.23 : 0.19),
                        Self.amber.opacity(colorScheme == .dark ? 0.25 : 0.22),
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                RadialGradient(
                    colors: [Self.cyan.opacity(0.30), .clear],
                    center: UnitPoint(x: sample.x, y: sample.y),
                    startRadius: 6,
                    endRadius: 240
                )
                RadialGradient(
                    colors: [Self.pink.opacity(0.22), .clear],
                    center: UnitPoint(x: 1.0 - sample.x, y: 1.0 - sample.y),
                    startRadius: 6,
                    endRadius: 240
                )
            }
        }
        .overlay {
            if let sheenPhase {
                GeometryReader { geometry in
                    let travel = geometry.size.width * 1.9
                    let xOffset = -geometry.size.width * 0.6 + travel * sheenPhase
                    LinearGradient(
                        colors: [
                            .clear,
                            .white.opacity(0.22),
                            Self.cyan.opacity(0.28),
                            Self.amber.opacity(0.18),
                            .clear,
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                    .frame(width: geometry.size.width * 0.42)
                    .rotationEffect(.degrees(18))
                    .scaleEffect(y: 1.8)
                    .offset(x: xOffset)
                }
                .allowsHitTesting(false)
            }
        }
        .clipShape(.rect(cornerRadius: 22, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .stroke(.white.opacity(colorScheme == .dark ? 0.16 : 0.5), lineWidth: 0.75)
                .allowsHitTesting(false)
        }
        .padding(1.5)
        .background {
            RoundedRectangle(cornerRadius: 23.5, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [
                            Self.cyan.opacity(0.96),
                            Self.violet.opacity(0.96),
                            Self.pink.opacity(0.88),
                            Self.amber.opacity(0.96),
                            Self.emerald.opacity(0.96),
                            Self.cyan.opacity(0.96),
                        ],
                        startPoint: rimStart,
                        endPoint: rimEnd
                    )
                )
        }
        .shadow(color: Self.cyan.opacity(colorScheme == .dark ? 0.34 : 0.24), radius: 14, y: 6)
        .shadow(color: Self.violet.opacity(colorScheme == .dark ? 0.24 : 0.16), radius: 10, y: 4)
        .padding(.vertical, 4)
    }

    private var headerBar: some View {
        HStack(spacing: 6) {
            HStack(spacing: 2) {
                headerSparkle(color: Self.cyan, size: 12, delay: 0.0, yOffset: 0)
                headerSparkle(color: Self.amber, size: 8.5, delay: 0.45, yOffset: 2)
                headerSparkle(color: Self.violet, size: 8.5, delay: 0.9, yOffset: -1.5)
            }
            .accessibilityHidden(true)

            Text(labelTitle)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)

            Text("· \(ShinyPostLabel.oddsText)")
                .font(.caption2.monospaced())
                .foregroundStyle(.secondary)
                .lineLimit(1)

            Spacer(minLength: 4)

            Button {
                isShowingLabels = true
            } label: {
                HStack(spacing: 5) {
                    AsyncImage(url: services.accountBadgeProfiles.profile(for: shinyLabel.source)?.avatar) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        ShinySparkleShape()
                            .fill(
                                LinearGradient(
                                    colors: [Self.cyan, Self.violet, Self.amber],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                            .padding(1)
                    }
                    .frame(width: 13, height: 13)
                    .clipShape(.rect(cornerRadius: 3))

                    Text(labelerName)
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 3.5)
                .background(sheetBackground.opacity(0.78), in: .capsule)
                .overlay {
                    Capsule()
                        .stroke(Self.cyan.opacity(0.45), lineWidth: 0.75)
                }
            }
            .buttonStyle(.plain)
            .sensoryFeedback(.selection, trigger: isShowingLabels)
            .accessibilityLabel("\(labelTitle), labeled by \(labelerName)")
            .accessibilityHint("Shows label details")
        }
        .padding(.horizontal, 8)
        .padding(.top, 3)
    }

    private func headerSparkle(color: Color, size: CGFloat, delay: Double, yOffset: CGFloat) -> some View {
        ShinySparkleShape()
            .fill(color)
            .frame(width: size, height: size)
            .offset(y: yOffset)
            .scaleEffect(reduceMotion ? 1.0 : (isHeaderTwinkling ? 1.18 : 0.76))
            .opacity(reduceMotion ? 0.94 : (isHeaderTwinkling ? 1.0 : 0.45))
            .animation(
                reduceMotion ? nil : .easeInOut(duration: 1.4).repeatForever(autoreverses: true).delay(delay),
                value: isHeaderTwinkling
            )
    }
}
