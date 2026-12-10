import Foundation

/// Episode files saved on this device only, per viewer. Downloads go straight to the publisher.
@MainActor
@Observable
final class PodcastDownloadStore {
    private(set) var progress: [String: Double] = [:]
    private(set) var downloaded: Set<String> = []
    private(set) var failures: [String: String] = [:]
    @ObservationIgnored private var tasks: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private let viewer: String

    init(viewer: String) {
        self.viewer = viewer
        if let files = try? FileManager.default.contentsOfDirectory(atPath: directory.path) {
            downloaded = Set(files.compactMap { $0.split(separator: ".").first.map(String.init) })
        }
    }

    private var directory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appending(path: "Podcasts/\(PodcastRecordKey.make(viewer))", directoryHint: .isDirectory)
    }

    private func fileURL(for episode: PodcastEpisode) -> URL {
        let ext = episode.audioURL?.pathExtension.lowercased()
        let safe = ["mp3", "m4a", "aac", "mp4", "ogg", "opus", "wav"].contains(ext ?? "") ? ext! : "mp3"
        return directory.appending(path: "\(PodcastRecordKey.make(episode.id)).\(safe)")
    }

    func localURL(for episode: PodcastEpisode) -> URL? {
        guard downloaded.contains(PodcastRecordKey.make(episode.id)) else { return nil }
        let url = fileURL(for: episode)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func isDownloaded(_ episode: PodcastEpisode) -> Bool { localURL(for: episode) != nil }

    func download(_ episode: PodcastEpisode) {
        guard tasks[episode.id] == nil, let source = episode.audioURL else { return }
        failures[episode.id] = nil
        progress[episode.id] = 0
        tasks[episode.id] = Task { [weak self] in
            guard let self else { return }
            defer { self.tasks[episode.id] = nil; self.progress[episode.id] = nil }
            do {
                let (temporary, response) = try await URLSession.shared.download(from: source, delegate: nil)
                guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                    throw SocialWireError.badResponse("The Publisher Did Not Return This Episode.")
                }
                try FileManager.default.createDirectory(at: self.directory, withIntermediateDirectories: true)
                var destination = self.fileURL(for: episode)
                try? FileManager.default.removeItem(at: destination)
                try FileManager.default.moveItem(at: temporary, to: destination)
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                try? destination.setResourceValues(values)
                self.downloaded.insert(PodcastRecordKey.make(episode.id))
            } catch is CancellationError {
            } catch {
                self.failures[episode.id] = error.localizedDescription
            }
        }
    }

    func cancel(_ episode: PodcastEpisode) {
        tasks[episode.id]?.cancel()
    }

    func delete(_ episode: PodcastEpisode) {
        if let url = localURL(for: episode) { try? FileManager.default.removeItem(at: url) }
        downloaded.remove(PodcastRecordKey.make(episode.id))
    }

    /// Removes this viewer's files, for sign-out.
    func deleteAll() {
        for task in tasks.values { task.cancel() }
        try? FileManager.default.removeItem(at: directory)
        downloaded = []
    }
}
