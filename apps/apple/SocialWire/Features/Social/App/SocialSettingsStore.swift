import Foundation
import SwiftData

import CryptoKit

@MainActor
final class SocialSettingsStore {
    private static var current: SocialSettingsStore?
    let viewer: String
    let container: ModelContainer
    let settings: AppSettings

    static func store(for viewer: String) -> SocialSettingsStore {
        if let current, current.viewer == viewer { return current }
        let store = SocialSettingsStore(viewer: viewer)
        current = store
        return store
    }

    private init(viewer: String) {
        self.viewer = viewer
        // The old single-row database belongs only to the first signed-in viewer.
        let ownerKey = "SocialSettings.legacyOwner"
        let defaults = UserDefaults.standard
        if defaults.string(forKey: ownerKey) == nil { defaults.set(viewer, forKey: ownerKey) }
        let hash = SHA256.hash(data: Data(viewer.utf8)).map { String(format: "%02x", $0) }.joined()
        let name = defaults.string(forKey: ownerKey) == viewer ? "SocialSettings" : "SocialSettings-\(hash)"
        let schema = Schema([AppSettings.self])
        let configuration = ModelConfiguration(name, schema: schema, cloudKitDatabase: .none)
        do {
            container = try ModelContainer(for: schema, configurations: [configuration])
            let context = container.mainContext
            if let row = try context.fetch(FetchDescriptor<AppSettings>()).first {
                settings = row
            } else {
                settings = AppSettings()
                context.insert(settings)
                try context.save()
            }
        } catch {
            fatalError("Social settings container failed: \(error)")
        }
    }
}
