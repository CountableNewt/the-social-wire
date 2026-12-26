import SwiftUI

struct SocialTerminology: Equatable, Sendable {
    enum Post: String, CaseIterable {
        case post = "Post", poast = "Poast", skeet = "Skeet"
    }

    enum Follower: String, CaseIterable {
        case follower = "Follower", oomf
    }

    enum Mutual: String, CaseIterable {
        case mutual = "Mutual", moot
    }

    var post: Post = .post
    var follower: Follower = .follower
    var mutual: Mutual = .mutual

    var posts: String { post.rawValue + "s" }
    var followers: String { follower.rawValue + "s" }
    var mutuals: String { mutual.rawValue + "s" }

    private static func key(_ viewerDID: String) -> String {
        "the-social-wire.social-terminology.v1.\(viewerDID)"
    }

    static func load(for viewerDID: String, defaults: UserDefaults = .standard) -> Self {
        resolve(defaults.dictionary(forKey: key(viewerDID))?.compactMapValues { $0 as? String } ?? [:])
    }

    static func resolve(_ values: [String: String]) -> Self {
        Self(
            post: values["post"].flatMap(Post.init(rawValue:)) ?? .post,
            follower: values["follower"].flatMap(Follower.init(rawValue:)) ?? .follower,
            mutual: values["mutual"].flatMap(Mutual.init(rawValue:)) ?? .mutual
        )
    }

    var fields: [String: String] {
        ["post": post.rawValue, "follower": follower.rawValue, "mutual": mutual.rawValue]
    }

    func save(for viewerDID: String, defaults: UserDefaults = .standard) {
        defaults.set(fields, forKey: Self.key(viewerDID))
    }
}

extension EnvironmentValues {
    @Entry var socialTerms = SocialTerminology()
}
