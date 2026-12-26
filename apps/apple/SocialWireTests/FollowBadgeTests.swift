import Foundation
import Testing
@testable import SocialWire

@MainActor
struct FollowBadgeTests {
    @Test func mutualsRequireBothDirections() {
        let store = PostManagementStore()
        store.ingest(Data("""
        {"feed":[
          {"post":{"author":{"did":"a","viewer":{"following":"at://one","followedBy":"at://two"}}}},
          {"post":{"author":{"did":"b","viewer":{"following":"at://one"}}}},
          {"post":{"author":{"did":"c","viewer":{"followedBy":"at://two"}}}},
          {"post":{"record":{"author":{"did":"spoof","viewer":{"following":"a","followedBy":"b"}}}}}
        ]}
        """.utf8))
        #expect(store.mutualDIDs == ["a"])
        store.ingest(Data(#"{"posts":[{"author":{"did":"a","viewer":{}}}]}"#.utf8))
        #expect(store.mutualDIDs.isEmpty)
    }
}
