import SwiftUI

/// Signs in again as the account whose services are in the environment, which may be delegated.
struct SocialReauthorizeButton: View {
    @Environment(AppServices.self) private var services
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(DelegatedAccountsModel.self) private var delegatedAccounts

    var body: some View {
        Button("Sign In Again") {
            Task {
                guard let did = try? await services.currentAccountDID() else { return }
                if did != appModel.viewerDID, let account = delegatedAccounts.accounts.first(where: { $0.did == did }) {
                    _ = await delegatedAccounts.reauthorize(account)
                } else {
                    _ = await appModel.reauthorizeSocialSession()
                }
            }
        }
    }
}
