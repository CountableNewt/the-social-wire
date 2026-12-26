import SwiftUI
#if os(iOS)
import UIKit
#endif

struct ProfileTabIcon: View {
#if os(macOS)
    let avatarImage: CGImage?
#else
    let avatarImage: UIImage?
#endif

    var body: some View {
        if let avatarImage {
#if os(macOS)
            Image(decorative: avatarImage, scale: 1)
                .resizable()
                .scaledToFill()
                .frame(width: 24, height: 24)
                .clipShape(.circle)
#else
            Image(uiImage: avatarImage)
                .clipShape(.circle)
                .accessibilityHidden(true)
#endif
        } else {
            Image(systemName: "person.crop.circle")
                .accessibilityHidden(true)
        }
    }
}
