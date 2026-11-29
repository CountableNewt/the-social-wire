enum ProfileSettingsSheet: String, Identifiable {
    case moderation
    case trustedVerifiers

    var id: String { rawValue }
}
