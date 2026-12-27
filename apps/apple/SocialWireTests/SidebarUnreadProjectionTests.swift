import Foundation
import Testing
@testable import SocialWire

@Suite("Sidebar unread projection")
struct SidebarUnreadProjectionTests {
    @Test("Sparse replacement clears normalized aliases and retains unrelated badges")
    func sparseReplacement() throws {
        let data = Data("""
        {"viewerDid":"did:plc:viewer",
         "allPublicationRows":[
           {"publicationId":"did:plc:alice","authorDid":"did:plc:alice","title":"Alice","discoveredAt":"","unreadCount":9,
            "appViewScope":{"authorDid":"did:plc:alice","publicationScopeAtUris":[],"publicationSiteUrls":[]}},
           {"publicationId":"did:plc:bob","authorDid":"did:plc:bob","title":"Bob","discoveredAt":"","unreadCount":7,
            "appViewScope":{"authorDid":"did:plc:bob","publicationScopeAtUris":[],"publicationSiteUrls":[]}}
         ],
         "myPublications":[],"subscribedUnfoldered":[],"followingTabPublications":[],
         "enrollAuthorDids":[],"refreshedAt":"",
         "unreadCountsByPublicationId":{"@did:plc:alice":9,"did:plc:bob":7}}
        """.utf8)
        let projection = try JSONDecoder().decode(PublicationSidebarResponseDTO.self, from: data)
        let updated = PublicationProjectionMapping.applyingUnreadCounts(
            to: projection, counts: [:], replacePublicationIds: ["did:plc:alice"]
        )
        #expect(updated.allPublicationRows[0].unreadCount == 0)
        #expect(updated.allPublicationRows[1].unreadCount == 7)
        #expect(updated.unreadCountsByPublicationId?["@did:plc:alice"] == nil)
        #expect(updated.unreadCountsByPublicationId?["did:plc:bob"] == 7)
    }

    @Test("Normalized counts update all matching rows without using legacy collection aliases")
    func normalizedReplacement() throws {
        let id = "at://did:plc:alice/site.standard.publication/news"
        let legacy = "at://did:plc:alice/com.standard.publication/news"
        let json = """
        {"viewerDid":"did:plc:viewer",
         "allPublicationRows":[
           {"publicationId":"\(id)","authorDid":"did:plc:alice","title":"News","discoveredAt":"","unreadCount":3,
            "appViewScope":{"authorDid":"did:plc:alice","publicationScopeAtUris":[],"publicationSiteUrls":[]}},
           {"publicationId":"\(legacy)","authorDid":"did:plc:alice","title":"Legacy","discoveredAt":"","unreadCount":4,
            "appViewScope":{"authorDid":"did:plc:alice","publicationScopeAtUris":[],"publicationSiteUrls":[]}}
         ],
         "myPublications":[],"subscribedUnfoldered":[],"followingTabPublications":[],
         "enrollAuthorDids":[],"refreshedAt":"",
         "unreadCountsByPublicationId":{"\(id)":3,"\(legacy)":4}}
        """
        let projection = try JSONDecoder().decode(PublicationSidebarResponseDTO.self, from: Data(json.utf8))
        let updated = PublicationProjectionMapping.applyingUnreadCounts(
            to: projection, counts: ["@\(id)": 2], replacePublicationIds: [id]
        )
        #expect(updated.allPublicationRows[0].unreadCount == 2)
        #expect(updated.allPublicationRows[1].unreadCount == 4)
        #expect(PublicationProjectionMapping.unreadCountsMap(from: updated)[id] == 2)
    }
}
