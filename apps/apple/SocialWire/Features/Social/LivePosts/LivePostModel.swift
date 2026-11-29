import Foundation
import Observation

/// Live posting state for the composer's keyboard bar.
@MainActor
@Observable
final class LivePostModel {
    private(set) var events: [LiveEvent] = []
    private(set) var publications: [LiveArticlePublication] = []
    private(set) var isWorking = false
    private(set) var publishedUpdates = 0
    var selectedEventURI: String?
    var errorMessage: String?

    private let client: LivePostClient

    init(client: LivePostClient) {
        self.client = client
    }

    static var isEnabled: Bool { SocialWireAPIEnvironment.toolsFeaturesReleased }

    var activeEvents: [LiveEvent] { events.filter { !$0.isEnded } }
    var selectedEvent: LiveEvent? { events.first { $0.uri == selectedEventURI } }

    func refresh() async {
        do {
            errorMessage = nil
            async let loadedEvents = client.events()
            async let loadedPublications = client.publications()
            events = try await loadedEvents
            publications = (try? await loadedPublications) ?? publications
            if selectedEvent?.isPublishableOnDevice != true { selectedEventURI = nil }
        } catch is CancellationError {
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func start(title: String, tags: [String], destination: LivePostDestination, publication: LiveArticlePublication?) async -> Bool {
        await perform {
            let event = try await self.client.start(title: title, tags: tags, destination: destination, publication: publication)
            self.replace(event)
            self.selectedEventURI = event.uri
        }
    }

    func publish(_ text: String, media: LiveUpdateMedia) async -> Bool {
        guard let event = selectedEvent else { return false }
        return await perform {
            self.replace(try await self.client.publish(text, media: media, to: event))
            self.publishedUpdates += 1
        }
    }

    func end(_ event: LiveEvent) async -> Bool {
        await perform {
            self.replace(try await self.client.end(event))
            if self.selectedEventURI == event.uri { self.selectedEventURI = nil }
        }
    }

    private func replace(_ event: LiveEvent) {
        events.removeAll { $0.uri == event.uri }
        events.insert(event, at: 0)
    }

    private func perform(_ operation: () async throws -> Void) async -> Bool {
        isWorking = true
        defer { isWorking = false }
        do {
            errorMessage = nil
            try await operation()
            return true
        } catch {
            if !ATProtoOAuthService.isUserCancellation(error) { errorMessage = error.localizedDescription }
            return false
        }
    }
}
