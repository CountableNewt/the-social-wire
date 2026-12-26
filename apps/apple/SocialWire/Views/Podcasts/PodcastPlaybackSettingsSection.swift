import SwiftUI

struct PodcastPlaybackSettingsSection: View {
    let library: PodcastLibraryModel

    private var rates: [Int] {
        Array(Set([50, 75, 80, 100, 120, 125, 150, 175, 200, 250, 300, library.settings.playbackRate])).sorted()
    }

    var body: some View {
        Section("Playback Defaults") {
            Picker("Default Playback Speed", selection: Binding(
                get: { library.settings.playbackRate },
                set: { rate in library.updateSettings { $0.playbackRate = rate } }
            )) {
                ForEach(rates, id: \.self) { rate in
                    Text("\(Double(rate) / 100, format: .number.precision(.fractionLength(0...2)))×")
                        .tag(rate)
                }
            }
            Toggle("Skip Silences by Default", isOn: Binding(
                get: { library.settings.skipSilence },
                set: { value in library.updateSettings { $0.skipSilence = value } }
            ))
            Picker("Skip Back", selection: Binding(
                get: { library.settings.backInterval },
                set: { seconds in library.updateSettings { $0.skipBackSeconds = seconds } }
            )) {
                ForEach(Array(Set([5, 10, 15, 20, 30, 45, 60, 90, 120, library.settings.backInterval])).sorted(), id: \.self) { seconds in
                    Text("\(seconds) Seconds").tag(seconds)
                }
            }
            Picker("Skip Forward", selection: Binding(
                get: { library.settings.forwardInterval },
                set: { seconds in library.updateSettings { $0.skipForwardSeconds = seconds } }
            )) {
                ForEach(Array(Set([5, 10, 15, 20, 30, 45, 60, 90, 120, library.settings.forwardInterval])).sorted(), id: \.self) { seconds in
                    Text("\(seconds) Seconds").tag(seconds)
                }
            }
            Text("Changes apply to the current episode and future episodes. Your personal Space syncs these settings across devices. Silence skipping works on downloaded episodes only.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }
}
