import SwiftUI

/// Shown until Skej holds a publishing grant for this account.
struct SchedulingConnectionView: View {
    @Environment(SchedulingModel.self) private var model
    @Environment(\.openURL) private var openURL

    var body: some View {
        ContentUnavailableView {
            Label("Connect Scheduling", systemImage: "calendar.badge.clock")
        } description: {
            Text("Authorize Skej to publish scheduled posts for this account, then return here and check the connection.")
        } actions: {
            if let url = model.connectURL {
                Button("Connect Account") { openURL(url) }
                    .buttonStyle(.borderedProminent)
            }
            Button(model.isLoading ? "Checking…" : "Check Connection") {
                Task { await model.refresh() }
            }
            .disabled(model.isLoading)
        }
    }
}
