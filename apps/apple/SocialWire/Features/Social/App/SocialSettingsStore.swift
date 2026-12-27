import Foundation
import SwiftData

/// Local store for Quill's per-device Social settings (moderation, verification, playback).
///
/// Kept separate from the reader's SwiftData container so adding Social settings never
/// migrates the reader cache. The single row is seeded on creation, matching Quill.
@MainActor
enum SocialSettingsStore {
    static let container: ModelContainer = {
        let schema = Schema([AppSettings.self])
        let configuration = ModelConfiguration("SocialSettings", schema: schema, cloudKitDatabase: .none)
        do {
            let container = try ModelContainer(for: schema, configurations: [configuration])
            let context = ModelContext(container)
            if try context.fetch(FetchDescriptor<AppSettings>()).isEmpty {
                context.insert(AppSettings())
                try context.save()
            }
            return container
        } catch {
            fatalError("Social settings container failed: \(error)")
        }
    }()
}
