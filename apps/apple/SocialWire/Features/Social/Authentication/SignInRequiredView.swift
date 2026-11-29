import SwiftUI

/// Stands in for content in an auxiliary window while there's no session. Signing in happens
/// in the main window, which owns the login screen.
struct SignInRequiredView: View {
    var body: some View {
        ContentUnavailableView(
            "Sign In to Continue",
            systemImage: "person.crop.circle.badge.questionmark",
            description: Text("Sign in to The Social Wire in the main window to see this.")
        )
    }
}
