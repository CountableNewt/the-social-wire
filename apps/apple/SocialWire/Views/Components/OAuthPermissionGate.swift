import SwiftUI

/// Restored destinations show an explanation; only the button launches consent.
struct OAuthPermissionGate<Content: View>: View {
    let auth: ATProtoOAuthService
    let requiredScopes: Set<String>
    let featureTitle: String
    let content: () -> Content
    let onGranted: () async -> Void
    @State private var requesting = false
    @State private var failure: String?

    init(auth: ATProtoOAuthService, requiredScopes: Set<String>, featureTitle: String,
         onGranted: @escaping () async -> Void = {}, @ViewBuilder content: @escaping () -> Content) {
        self.auth = auth
        self.requiredScopes = requiredScopes
        self.featureTitle = featureTitle
        self.onGranted = onGranted
        self.content = content
    }

    var body: some View {
        if ATProtoOAuthService.grants(auth.session?.scope, contain: requiredScopes) {
            content()
        } else {
            ContentUnavailableView {
                Label("Allow \(featureTitle) Permissions", systemImage: "hand.raised")
            } description: {
                Text(failure ?? "Allow additional permissions to use \(featureTitle). Your reader session stays signed in.")
            } actions: {
                Button(requesting ? "Requesting Permissions" : "Allow Permissions") {
                    guard !requesting else { return }
                    requesting = true
                    failure = nil
                    Task {
                        defer { requesting = false }
                        do { try await auth.ensureScopes(requiredScopes); await onGranted() }
                        catch { if !ATProtoOAuthService.isUserCancellation(error) { failure = error.localizedDescription } }
                    }
                }
                .disabled(requesting)
            }
        }
    }
}
