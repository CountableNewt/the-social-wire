import AVKit
import SwiftUI

struct MacStreamMiniPlayer: View {
    let did: String?
    @State private var player = AVPlayer()

    var body: some View {
        VideoPlayer(player: player)
            .frame(minWidth: 320, minHeight: 180)
            .task(id: did) {
                guard let did, MacStreamChannel.validDID(did),
                      let url = URL(string: "https://stream.place/" + did),
                      let playlist = ExternalMediaURL.streamplacePlaylist(url) else { return }
                player.replaceCurrentItem(with: AVPlayerItem(url: playlist))
                player.play()
            }
            .onDisappear {
                player.pause()
                player.replaceCurrentItem(with: nil)
            }
    }
}
