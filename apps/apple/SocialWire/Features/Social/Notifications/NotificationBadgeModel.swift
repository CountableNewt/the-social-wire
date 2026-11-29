import Foundation
import Observation

@MainActor
@Observable
final class NotificationBadgeModel {
    private(set) var unreadCount = 0

    private let request: AppServices.AppViewRequest

    init(request: @escaping AppServices.AppViewRequest) {
        self.request = request
    }

    func refresh() async {
        guard let data = try? await request("app.bsky.notification.getUnreadCount", [:]),
              let response = try? JSONDecoder().decode(Response.self, from: data) else { return }
        unreadCount = response.count
    }

    func clear() {
        unreadCount = 0
    }
}

private extension NotificationBadgeModel {
    struct Response: Decodable {
        let count: Int
    }
}
