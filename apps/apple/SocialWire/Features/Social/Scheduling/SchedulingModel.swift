import Foundation
import Observation

/// Shared state for Scheduled Posts and the Content Calendar.
@MainActor
@Observable
final class SchedulingModel {
    enum Connection: Equatable { case unknown, connected, disconnected }

    private(set) var items: [SkejScheduleSummary] = []
    private(set) var connection = Connection.unknown
    private(set) var isLoading = false
    private(set) var isMutating = false
    private(set) var completedMutations = 0
    var errorMessage: String?

    private let client: SkejSchedulingClient

    init(client: SkejSchedulingClient) {
        self.client = client
    }

    static var isEnabled: Bool { SocialWireAPIEnvironment.toolsFeaturesReleased }

    var connectURL: URL? { client.connectURL }

    /// Upcoming and in-flight items first, then history newest-first.
    var upcoming: [SkejScheduleSummary] {
        items.filter { [.draft, .scheduled, .blocked, .publishing, .failed].contains($0.status) }
            .sorted { ($0.date ?? .distantFuture) < ($1.date ?? .distantFuture) }
    }

    var history: [SkejScheduleSummary] {
        items.filter { [.published, .canceled].contains($0.status) }
            .sorted { ($0.date ?? .distantPast) > ($1.date ?? .distantPast) }
    }

    func items(on day: Date, calendar: Calendar = .current) -> [SkejScheduleSummary] {
        items.filter { $0.date.map { calendar.isDate($0, inSameDayAs: day) } ?? false }
            .sorted { ($0.date ?? .distantPast) < ($1.date ?? .distantPast) }
    }

    func refresh() async {
        isLoading = true
        defer { isLoading = false }
        do {
            errorMessage = nil
            guard try await client.isConnected() else {
                connection = .disconnected
                items = []
                return
            }
            connection = .connected
            items = try await client.list()
        } catch is CancellationError {
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func schedule(text: String, at date: Date) async -> Bool {
        await mutate { try await self.client.schedulePost(text: text, at: date) }
    }

    func reschedule(_ item: SkejScheduleSummary, to date: Date) async -> Bool {
        await mutate { try await self.client.reschedule(item, to: date) }
    }

    func cancel(_ item: SkejScheduleSummary) async -> Bool {
        await mutate { try await self.client.cancel(item) }
    }

    private func mutate(_ operation: () async throws -> SkejScheduleSummary) async -> Bool {
        isMutating = true
        defer { isMutating = false }
        do {
            errorMessage = nil
            let updated = try await operation()
            items.removeAll { $0.id == updated.id }
            items.append(updated)
            completedMutations += 1
            return true
        } catch SkejSchedulingError.needsConnection {
            connection = .disconnected
            errorMessage = SkejSchedulingError.needsConnection.localizedDescription
            return false
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }
}
