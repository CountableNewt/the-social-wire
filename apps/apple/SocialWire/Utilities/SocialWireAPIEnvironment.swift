import Foundation

/// Base URL for the deployed Go API and OAuth metadata.
enum SocialWireAPIEnvironment {
    private static let productionBaseURLString = "https://api.thesocialwire.app"
    private static let testingBaseURLString = "https://api.testing.thesocialwire.app"

    /// Debug simulators/devices and explicit `Beta` builds hit the testing API.
    /// TestFlight and App Store archives use `Release` and production.
    static var baseURLString: String {
        #if DEBUG || SOCIALWIRE_TESTING_API
        testingBaseURLString
        #else
        productionBaseURLString
        #endif
    }

    static var baseURL: URL {
        guard let url = URL(string: baseURLString), url.scheme == "https", url.host != nil else {
            preconditionFailure("Invalid Social Wire API base URL.")
        }
        return url
    }

    /// Public sharing pages must target the same deployment as the API.
    static var webBaseURLString: String {
        #if DEBUG || SOCIALWIRE_TESTING_API
        "https://testing.thesocialwire.app"
        #else
        "https://thesocialwire.app"
        #endif
    }

    /// Discoverable OAuth **`client_id`** (**`GET .../ios-client-metadata.json`**).
    static var iosClientMetadataURL: URL {
        baseURL.appendingPathComponent("ios-client-metadata.json")
    }

#if os(macOS) || DEBUG || SOCIALWIRE_TESTING_API
    static let toolsFeaturesReleased = true
#else
    static let toolsFeaturesReleased = false
#endif

    /// iOS podcasts remain limited to testing builds.
    static var podcastsEnabled: Bool {
        #if os(macOS) || DEBUG || SOCIALWIRE_TESTING_API
        true
        #else
        false
        #endif
    }

    /// Streamplace remains available to other builds while TestFlight testing is paused.
    static var streamplaceEnabled: Bool {
        #if SOCIALWIRE_TESTFLIGHT
        false
        #else
        true
        #endif
    }

    /// Native delegated-account management is available from Profile Settings.
    static let brandAccountsEnabled = true

}
