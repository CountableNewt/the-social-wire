import Foundation

/// Normalizes self-reported profile pronouns for display next to a name.
enum ProfilePronouns {
    /// The trimmed, lowercased pronouns, or `nil` when the profile doesn't set any.
    static func display(_ pronouns: String?) -> String? {
        guard let pronouns = pronouns?.trimmingCharacters(in: .whitespacesAndNewlines),
              !pronouns.isEmpty else { return nil }
        return pronouns.lowercased()
    }
}
