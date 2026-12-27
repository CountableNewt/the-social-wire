import AVKit
import SwiftUI

/// Renders a clip on device, publishes it to the viewer's repository and offers a video to share.
struct PodcastClipEditorView: View {
    let library: PodcastLibraryModel
    let episode: PodcastEpisode
    let show: PodcastShow?
    let showTitle: String
    let cues: [PodcastTranscriptCue]
    @Environment(\.dismiss) private var dismiss
    @State private var start = ""
    @State private var end = ""
    @State private var title = ""
    @State private var note = ""
    @State private var preview: AVPlayer?
    @State private var renderedAudio: URL?
    @State private var renderedKey: String?
    @State private var video: URL?
    @State private var shareURL: URL?
    @State private var status: String?
    @State private var error: String?
    @State private var isWorking = false
    @State private var published = 0

    private var duration: Double { library.player.duration > 0 ? library.player.duration : episode.durationSeconds ?? 0 }

    var body: some View {
        NavigationStack {
            Form {
                if let shareURL {
                    Section {
                        Label("Your Clip Is Published.", systemImage: "checkmark.circle")
                        ShareLink("Share Link", item: shareURL)
                        if let video { ShareLink("Share Video", item: video) }
                    } footer: { Text("Share the video to post the clip on Bluesky or anywhere else.") }
                } else {
                    Section {
                        LabeledContent("Start") {
                            TextField("0:00", text: $start).multilineTextAlignment(.trailing)
#if os(iOS)
                            .keyboardType(.numbersAndPunctuation)
#endif
                        }
                        Button("Use Current Time For Start") { start = PodcastTime.format(library.player.position) }
                        LabeledContent("End") {
                            TextField("0:30", text: $end).multilineTextAlignment(.trailing)
#if os(iOS)
                            .keyboardType(.numbersAndPunctuation)
#endif
                        }
                        Button("Use Current Time For End") { end = PodcastTime.format(library.player.position) }
                    } footer: { Text("Clips can be up to ten minutes long and are made on this device.") }
                    Section {
                        TextField(episode.title, text: $title)
                        TextField("Note", text: $note, axis: .vertical).lineLimit(2...5)
                    }
                    Section {
                        Button("Preview", systemImage: "play.circle") { Task { await renderPreview() } }.disabled(isWorking)
                        Button("Publish Clip", systemImage: "paperplane") { Task { await publish() } }.disabled(isWorking)
                    }
                    if let status { Section { Label(status, systemImage: "hourglass") } }
                    if let error { Section { Text(error).foregroundStyle(.red) } }
                }
            }
            .navigationTitle("Create Clip")
            .platformInlineNavigationTitle()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(shareURL == nil ? "Cancel" : "Done") { dismiss() } } }
            .sensoryFeedback(.success, trigger: published)
            .onAppear {
                let endAt = max(min(library.player.position, duration > 0 ? duration : library.player.position), 30)
                start = PodcastTime.format(max(0, endAt - 30))
                end = PodcastTime.format(endAt)
                library.player.pause()
            }
            .onDisappear { preview?.pause() }
        }
    }

    private func range() -> (Double, Double)? {
        guard let startSeconds = PodcastTime.parse(start), let endSeconds = PodcastTime.parse(end) else {
            error = "Use Times Like 12:30 Or 1:02:03."
            return nil
        }
        if let problem = PodcastClipRenderer.validate(start: startSeconds, end: endSeconds, duration: duration) { error = problem; return nil }
        return (startSeconds, endSeconds)
    }

    private func render() async -> (URL, Double, Double)? {
        guard let (startSeconds, endSeconds) = range() else { return nil }
        let key = "\(startSeconds)-\(endSeconds)"
        if key == renderedKey, let renderedAudio { return (renderedAudio, startSeconds, endSeconds) }
        guard let source = library.downloads.localURL(for: episode) ?? episode.audioURL else { error = "Audio Is Unavailable."; return nil }
        isWorking = true
        status = "Preparing Audio…"
        error = nil
        defer { isWorking = false; status = nil }
        do {
            let audio = try await PodcastClipRenderer.renderAudio(source: source, start: startSeconds, end: endSeconds)
            renderedAudio = audio
            renderedKey = key
            return (audio, startSeconds, endSeconds)
        } catch {
            self.error = error.localizedDescription
            return nil
        }
    }

    private func renderPreview() async {
        guard let (audio, _, _) = await render() else { return }
        preview = AVPlayer(url: audio)
        preview?.play()
    }

    private func publish() async {
        guard let (audio, startSeconds, endSeconds) = await render() else { return }
        isWorking = true
        defer { isWorking = false; status = nil }
        do {
            let clipCues = cues.filter { $0.startSeconds >= startSeconds && $0.startSeconds < endSeconds }
            status = "Publishing Clip…"
            let clipTitle = title.trimmingCharacters(in: .whitespaces).isEmpty ? episode.title : title
            let result = try await library.publisher().publish(audio: audio, episode: episode, show: show, showTitle: showTitle,
                start: startSeconds, end: endSeconds, title: clipTitle, note: note, transcript: clipCues.map(\.text))
            status = "Rendering Video…"
            let artworkURL = episode.isPrivate ? nil : (episode.artworkUrl ?? show?.artworkUrl).flatMap(URL.init(string:))
            var artwork: Data?
            if let artworkURL { artwork = try? await URLSession.shared.data(from: artworkURL).0 }
            video = try? await PodcastClipRenderer.renderVideo(audio: audio, card: .init(
                showTitle: showTitle, episodeTitle: episode.title, clipTitle: clipTitle, artwork: artwork, captions: clipCues, clipStart: startSeconds))
            shareURL = PodcastClipPublisher.shareURL(did: library.viewer, rkey: result.rkey)
            published += 1
        } catch {
            self.error = error.localizedDescription
        }
    }
}
