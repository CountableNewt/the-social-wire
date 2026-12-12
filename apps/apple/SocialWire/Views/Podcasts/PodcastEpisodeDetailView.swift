import SwiftUI

/// Episode details with playback, Up Next, download and clip actions.
struct PodcastEpisodeDetailView: View {
    let library: PodcastLibraryModel
    let episode: PodcastEpisode
    let show: PodcastShow?
    let showTitle: String
    @State private var chapters: [PodcastChapter] = []
    @State private var transcript: PodcastTranscript?
    @State private var isClipEditorPresented = false
    @State private var queueFeedback = 0

    private var player: PodcastPlaybackController { library.player }
    private var isLoaded: Bool { player.episode?.id == episode.id }

    var body: some View {
        List {
            Section {
                HStack(alignment: .top, spacing: 16) {
                    PodcastArtworkView(url: episode.artworkUrl ?? show?.artworkUrl, size: 96)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(showTitle).font(.subheadline).foregroundStyle(.secondary)
                        Text(episode.title).font(.headline)
                        if let date = episode.publishedDate {
                            Text(date.formatted(date: .abbreviated, time: .omitted)).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                if isLoaded {
                    PodcastTransportControls(player: player, backSeconds: library.settings.backInterval, forwardSeconds: library.settings.forwardInterval)
                        .padding(.vertical, 8)
                } else {
                    Button("Play Episode", systemImage: "play.fill") { library.play(episode, showTitle: showTitle) }
                }
            }
            Section {
                Button(library.isQueued(episode) ? "Remove From Up Next" : "Add To Up Next",
                       systemImage: library.isQueued(episode) ? "text.badge.minus" : "text.badge.plus") {
                    if library.isQueued(episode) { library.dequeue(episode.id) } else { library.enqueue(episode, showTitle: showTitle) }
                    queueFeedback += 1
                }
                downloadButton
                if isLoaded {
                    Button("Create Clip", systemImage: "scissors") { isClipEditorPresented = true }
                }
            }
            if isLoaded {
                Section("Playback") {
                    Picker("Speed", selection: Binding(get: { library.settings.playbackRate }, set: { rate in library.updateSettings { $0.playbackRate = rate } })) {
                        ForEach([80, 100, 120, 150, 175, 200, 250, 300], id: \.self) { rate in
                            Text(String(format: rate % 10 == 0 ? "%.1f×" : "%.2f×", Double(rate) / 100)).tag(rate)
                        }
                    }
                    Toggle("Skip Silences", isOn: Binding(get: { library.settings.skipSilence }, set: { value in library.updateSettings { $0.skipSilence = value } }))
                    if library.settings.skipSilence {
                        switch library.silenceStatus {
                        case .analyzing: Label("Finding Silences…", systemImage: "waveform")
                        case .unavailable: Label("Download This Episode To Skip Silences", systemImage: "arrow.down.circle")
                        case .active: Label("Skipping Silences", systemImage: "waveform.badge.minus")
                        case .off: EmptyView()
                        }
                    }
                }
            }
            if !chapters.isEmpty {
                Section("Chapters") {
                    ForEach(Array(chapters.enumerated()), id: \.offset) { _, chapter in
                        Button { seek(chapter.startSeconds) } label: {
                            HStack {
                                Text(PodcastTime.format(chapter.startSeconds)).monospacedDigit().foregroundStyle(.secondary)
                                Text(chapter.title)
                                Spacer(minLength: 0)
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            if let transcript, !transcript.cues.isEmpty || !transcript.text.isEmpty {
                Section("Transcript") {
                    if transcript.cues.isEmpty {
                        Text(transcript.text).font(.callout)
                    } else {
                        ForEach(Array(transcript.cues.prefix(400).enumerated()), id: \.offset) { _, cue in
                            Button { seek(cue.startSeconds) } label: {
                                HStack(alignment: .firstTextBaseline) {
                                    Text(PodcastTime.format(cue.startSeconds)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                                    Text(cue.text).font(.callout)
                                    Spacer(minLength: 0)
                                }
                                .contentShape(.rect)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            if let description = episode.description, !description.isEmpty {
                Section("Show Notes") { Text(PodcastTime.plainNotes(description)).font(.callout) }
            }
        }
        .navigationTitle(episode.title)
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.success, trigger: queueFeedback)
        .task(id: episode.id) {
            chapters = episode.chapters ?? []
            if chapters.isEmpty, episode.chapterSourceUrl != nil { chapters = (try? await library.chapters(for: episode)) ?? [] }
            transcript = try? await library.transcript(for: episode)
        }
        .sheet(isPresented: $isClipEditorPresented) {
            PodcastClipEditorView(library: library, episode: episode, show: show, showTitle: showTitle, cues: transcript?.cues ?? [])
        }
    }

    @ViewBuilder
    private var downloadButton: some View {
        let downloads = library.downloads
        if let fraction = downloads.progress[episode.id] {
            Button("Downloading \(Int(fraction * 100))%", systemImage: "stop.circle") { downloads.cancel(episode) }
        } else if downloads.isDownloaded(episode) {
            Button("Remove Download", systemImage: "trash", role: .destructive) { downloads.delete(episode) }
        } else {
            Button("Download", systemImage: "arrow.down.circle") { downloads.download(episode) }
            if let failure = downloads.failures[episode.id] { Text(failure).font(.caption).foregroundStyle(.secondary) }
        }
    }

    private func seek(_ seconds: Double) {
        if !isLoaded { library.play(episode, showTitle: showTitle) }
        player.seek(seconds)
    }
}
