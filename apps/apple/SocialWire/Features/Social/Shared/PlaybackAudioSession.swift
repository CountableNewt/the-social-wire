import AVFAudio

enum PlaybackAudioSession {
    /// Configure before creating a player. AVPlayer activates the session when needed,
    /// so simply opening Quill does not acquire an active audio session.
    static func configure() throws {
#if os(iOS)
        let session = AVAudioSession.sharedInstance()
        guard session.category != .playback
            || session.mode != .default
            || session.categoryOptions != [.mixWithOthers] else { return }
        // Playback bypasses Silent Mode; mixing preserves music and podcasts at full volume.
        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
#endif
    }
}
