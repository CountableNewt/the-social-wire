import SwiftUI

extension EnvironmentValues {
    /// The account whose profile is open. Its posts stay visible there even while it is muted.
    @Entry var openedProfileDID: String?
}
