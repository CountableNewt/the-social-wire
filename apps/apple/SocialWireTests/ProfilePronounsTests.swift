import Foundation
import Testing
@testable import SocialWire

@Suite("Profile Pronouns")
struct ProfilePronounsTests {
    @Test("Pronouns display trimmed and lowercased")
    func normalizesPronouns() {
        #expect(ProfilePronouns.display("  She/Her ") == "she/her")
        #expect(ProfilePronouns.display("they/them") == "they/them")
    }

    @Test("Missing or blank pronouns are hidden", arguments: [nil, "", "   ", "\n"])
    func hidesBlankPronouns(pronouns: String?) {
        #expect(ProfilePronouns.display(pronouns) == nil)
    }

    @Test("Notification and Explore actors decode pronouns from App View profiles")
    func decodesActorPronouns() throws {
        let json = Data(#"{"did":"did:plc:alice","handle":"alice.test","displayName":"Alice","pronouns":"she/her"}"#.utf8)
        let author = try JSONDecoder().decode(NotificationsModel.NotificationItem.Author.self, from: json)
        let actor = try JSONDecoder().decode(ExploreModel.Actor.self, from: json)
        #expect(author.pronouns == "she/her")
        #expect(actor.pronouns == "she/her")
    }
}
