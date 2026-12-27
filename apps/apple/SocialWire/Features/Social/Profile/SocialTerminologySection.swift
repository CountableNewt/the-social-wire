import SwiftUI

struct SocialTerminologySection: View {
    @Bindable var social: SocialEnvironment

    var body: some View {
        let terms = social.terminology
        Section {
            Picker("Posts", selection: $social.terminology.post) {
                ForEach(SocialTerminology.Post.allCases, id: \.self) { Text($0.rawValue + "s") }
            }
            Picker("Followers", selection: $social.terminology.follower) {
                ForEach(SocialTerminology.Follower.allCases, id: \.self) { Text($0.rawValue + "s") }
            }
            Picker("Mutuals", selection: $social.terminology.mutual) {
                ForEach(SocialTerminology.Mutual.allCases, id: \.self) { Text($0.rawValue + "s") }
            }
        } header: {
            Text("Social Terminology")
        } footer: {
            if let notice = social.terminologyStore.syncNotice { Text(notice) }
            Text("1 \(terms.post.rawValue) · 2 \(terms.followers) · 3 \(terms.mutuals)")
        }
    }
}
