import SwiftUI

struct ScheduledContentPrivacySection: View {
    @Environment(SocialWireAppModel.self) private var appModel
    let model: ScheduledContentPrivacy
    let owner: String

    var body: some View {
        Section("Scheduled Content Privacy") {
            if model.owner == owner {
                ForEach(model.results.keys.sorted(), id: \.self) { did in
                    if let result = model.results[did] {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(did == owner ? "Personal Account" : did).font(.headline)
                            detail(result, did: did)
                        }
                    }
                }
            }
            if let settingsURL = URL(string: SocialWireAPIEnvironment.webBaseURLString + "/me/settings#private-content") {
                Link("Verify Article Drafts in Web Settings", destination: settingsURL)
            }
            Button("Verify Scheduled Content") { Task { await appModel.verifySchedulePrivacy(force: true) } }
                .disabled(model.owner == owner && model.results.values.contains(.checking))
        }
    }

    @ViewBuilder
    private func detail(_ result: ScheduledContentPrivacy.Result, did: String) -> some View {
        switch result {
        case .checking: ProgressView("Checking scheduled posts and articles…")
        case let .verified(posts, articles):
            Text("Verified \(posts) post schedules and \(articles) article schedules in your Space. No public schedule records remain.")
        case .reconnect:
            Text("Scheduling needs permission to check this account’s Space and clean up public schedules.")
            if let url = ScheduledContentPrivacy.connectionURL(for: did) { Link("Reconnect Scheduling", destination: url) }
        case .signIn:
            if did == owner { Text("Sign in again and approve personal Space access, then verify again.") }
            else { Text("Reauthorize this account in Delegated Accounts and approve personal Space access, then verify again.") }
        case .unsupported: Text("This account’s PDS does not support private scheduling in Spaces. Public cleanup could not be verified.")
        case .incomplete: Text("The scheduler could not confirm both private storage and public cleanup. Verify again to resume.")
        case let .unavailable(status):
            if let status { Text("Verification could not finish (HTTP \(status)). Try again.") }
            else { Text("Verification could not reach the scheduler. Try again.") }
        }
    }
}
