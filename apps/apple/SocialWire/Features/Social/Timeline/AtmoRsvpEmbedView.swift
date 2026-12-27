import Feeds
import SwiftUI

struct AtmoRsvpEmbedView: View {
    @Environment(\.socialTerms) private var terms
    let metadata: AtmoRsvpEmbedMetadata
    let destination: URL
    let thumbnailURL: URL?

    @Environment(AppServices.self) private var services
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var status: AtmoRsvpStatus?
    @State private var rkey: String?
    @State private var details: AtmoRsvpEmbedMetadata?
    @State private var isUpdating = false
    @State private var feedbackGeneration = 0

    init(metadata: AtmoRsvpEmbedMetadata, destination: URL, thumbnailURL: URL?) {
        self.metadata = metadata
        self.destination = destination
        self.thumbnailURL = thumbnailURL
        _status = State(initialValue: metadata.viewerStatus)
        _rkey = State(initialValue: metadata.viewerRkey)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Link(destination: destination) {
                VStack(alignment: .leading, spacing: 12) {
                    Label("atmo.rsvp", systemImage: "ticket")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)

                    if let thumbnailURL {
                        FeedMediaViewport(aspectRatio: 1.91, cornerRadius: 8) {
                            AsyncImage(url: thumbnailURL) { image in
                                image.resizable().scaledToFill()
                            } placeholder: {
                                Rectangle().fill(.fill.tertiary)
                            }
                        }
                    }

                    HStack(alignment: .center, spacing: 12) {
                        if let startsAt = metadata.startsAt, !dynamicTypeSize.isAccessibilitySize {
                            AtmoTicketDateBadge(
                                date: startsAt,
                                accentColor: AtmoTicketColor.color(forEventURI: metadata.eventURI)
                            )
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Text(metadata.name)
                                .font(.headline)
                                .foregroundStyle(.primary)
                                .fixedSize(horizontal: false, vertical: true)

                            if let startsAt = metadata.startsAt {
                                Label {
                                    Text(startsAt, format: .dateTime.weekday(.abbreviated).month(.abbreviated).day().hour().minute())
                                } icon: {
                                    Image(systemName: "calendar")
                                }
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .layoutPriority(1)
                    }

                    if let location = metadata.location {
                        Label(location, systemImage: "mappin.and.ellipse")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }

                    if let description = metadata.description, !description.isEmpty {
                        Text(description)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }

                    if !(details?.mutualAttendees ?? []).isEmpty {
                        HStack(spacing: 8) {
                            HStack(spacing: -8) {
                                ForEach((details?.mutualAttendees ?? []).prefix(5)) { attendee in
                                    AsyncImage(url: attendee.avatarURL) { image in
                                        image.resizable().scaledToFill()
                                    } placeholder: {
                                        Image(systemName: "person.circle.fill").foregroundStyle(.gray)
                                    }
                                    .frame(width: 26, height: 26)
                                    .background(.background, in: .circle)
                                    .clipShape(.circle)
                                    .overlay { Circle().stroke(.background, lineWidth: 2) }
                                    .accessibilityLabel(attendee.displayName ?? "\(terms.mutual.rawValue) attendee")
                                }
                            }

                            Text(followingResponseLabel)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .background(AtmoTicketColor.color(forEventURI: metadata.eventURI).opacity(0.10))
            .clipShape(AtmoTicketShape(notchAtTop: false), style: FillStyle(eoFill: true))

            AtmoTicketPerforation()
                .stroke(.separator, style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
                .frame(height: 1)
                .padding(.horizontal, 14)
                .accessibilityHidden(true)

            rsvpButtons
                .padding(14)
                .background(AtmoTicketColor.color(forEventURI: metadata.eventURI).opacity(0.18))
                .clipShape(AtmoTicketShape(notchAtTop: true), style: FillStyle(eoFill: true))
        }
        .task(id: destination) {
            details = nil
            guard let loaded = await services.resolveAtmoRsvpDetails(destination), !Task.isCancelled else { return }
            status = loaded.viewerStatus
            rkey = loaded.viewerRkey
            details = loaded
        }
        .sensoryFeedback(.selection, trigger: feedbackGeneration)
    }

    private var rsvpButtons: some View {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: 6))
                : AnyLayout(HStackLayout(spacing: 6))
            return layout {
                Button {
                    update(.going)
                } label: {
                    HStack(spacing: 6) {
                        Text("Going")
                        Spacer(minLength: 4)
                        Image(systemName: status == .going ? "checkmark.circle.fill" : "checkmark.circle")
                    }
                    .frame(maxWidth: .infinity)
                }
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(status == .going ? .isSelected : [])

                Button {
                    update(.interested)
                } label: {
                    HStack(spacing: 6) {
                        Text("Interested")
                        Spacer(minLength: 4)
                        Image(systemName: status == .interested ? "star.fill" : "star")
                    }
                    .frame(maxWidth: .infinity)
                }
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(status == .interested ? .isSelected : [])
            }
            .buttonStyle(ThemeChipButtonStyle())
            .disabled(isUpdating || details == nil)
    }

    private var followingResponseLabel: String {
        let count = (details?.mutualAttendees ?? []).count
        return count == 1 ? "1 person you follow responded" : "\(count) people you follow responded"
    }

    private func update(_ target: AtmoRsvpStatus) {
        guard !isUpdating else { return }
        isUpdating = true
        let next: AtmoRsvpStatus? = status == target ? nil : target
        let previousStatus = status
        let previousRkey = rkey
        status = next
        Task {
            defer { isUpdating = false }
            do {
                let updatedRkey = try await services.updateEventRsvp(
                    metadata.eventURI,
                    metadata.eventCID,
                    next,
                    rkey
                )
                rkey = updatedRkey
                feedbackGeneration += 1
            } catch {
                status = previousStatus
                rkey = previousRkey
            }
        }
    }
}
