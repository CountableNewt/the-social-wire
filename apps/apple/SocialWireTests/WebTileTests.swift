import CryptoKit
import Feeds
import Foundation
import Testing
@testable import SocialWire

@Suite("Web Tiles")
struct WebTileTests {
    private static func makeRawCID(for data: Data) -> String {
        let digest = SHA256.hash(data: data)
        var bytes: [UInt8] = [0x01, 0x55, 0x12, 0x20]
        bytes.append(contentsOf: digest)
        let alphabet = Array("abcdefghijklmnopqrstuvwxyz234567")
        var result = "b"
        var buffer = 0
        var bits = 0
        for byte in bytes {
            buffer = (buffer << 8) | Int(byte)
            bits += 8
            while bits >= 5 {
                bits -= 5
                result.append(alphabet[(buffer >> bits) & 0x1f])
            }
        }
        if bits > 0 {
            result.append(alphabet[(buffer << (5 - bits)) & 0x1f])
        }
        return result
    }

    @Test("Verifies CIDv1 SHA-256 digests and rejects tampered bytes")
    func verifiesCIDIntegrity() {
        let payload = Data("<!doctype html><title>Tile</title>".utf8)
        let cid = Self.makeRawCID(for: payload)

        #expect(WebTileCIDVerifier.verify(data: payload, matchesCID: cid))
        #expect(!WebTileCIDVerifier.verify(data: Data("tampered".utf8), matchesCID: cid))
        #expect(!WebTileCIDVerifier.verify(data: payload, matchesCID: "not-a-cid"))
    }

    @Test("Validates tile metadata and clamps tp-size heights")
    func validatesMetadataAndSizing() {
        let payload = Data("<h1>Tile</h1>".utf8)
        let cid = Self.makeRawCID(for: payload)
        let meta = WebTileSocialMetadata(
            uri: "at://did:plc:izttpdp3l6vss5crelt5kcux/ing.dasl.masl/3mcjwwoqjqs2v",
            did: "did:plc:izttpdp3l6vss5crelt5kcux",
            rkey: "3mcjwwoqjqs2v",
            cid: "bafyreirecord",
            manifestCid: nil,
            name: "Minesweeper",
            shortName: nil,
            description: "Fun game",
            categories: ["games"],
            themeColor: nil,
            backgroundColor: nil,
            sizing: WebTileSizing(width: 480, height: 320, minWidth: nil, minHeight: 200, maxWidth: nil, maxHeight: 500, fit: "height"),
            icon: nil,
            screenshot: nil,
            resources: [WebTileResource(path: "/", cid: cid, size: payload.count, contentType: "text/html", headers: nil)],
            totalSize: payload.count,
            fallbackUrl: "https://appmosphe.re/@did:plc:izttpdp3l6vss5crelt5kcux/3mcjwwoqjqs2v"
        )

        #expect(meta.isValid)
        #expect(WebTileProtocolScripts.initialHeight(for: meta) == 320)
        #expect(WebTileProtocolScripts.clampHeight(10, sizing: meta.sizing) == 200)
        #expect(WebTileProtocolScripts.clampHeight(2000, sizing: meta.sizing) == 500)
        #expect(WebTileProtocolScripts.clampHeight(10, sizing: nil) == 48)
        #expect(WebTileProtocolScripts.contentSecurityPolicy().contains("connect-src 'self' blob: data:"))
        #expect(WebTileProtocolScripts.blockExternalNetworkRuleListJSON.contains("^https?://"))
    }

    @Test("Parses ing.dasl.masl AT-URIs, appmosphe.re URLs, and post record embeds")
    @MainActor
    func parsesReferencesAndIngestsPostManagementEnvelopes() throws {
        let atRef = WebTileReference.parse(
            "at://did:plc:izttpdp3l6vss5crelt5kcux/ing.dasl.masl/3mcjwwoqjqs2v",
            cid: "bafyreitest"
        )
        #expect(atRef == WebTileReference(
            uri: "at://did:plc:izttpdp3l6vss5crelt5kcux/ing.dasl.masl/3mcjwwoqjqs2v",
            cid: "bafyreitest"
        ))
        #expect(WebTileReference.parse("https://appmosphe.re/@rpg.actor/3n2gvvgkkok2i") ==
                WebTileReference(uri: "at://rpg.actor/ing.dasl.masl/3n2gvvgkkok2i"))
        #expect(WebTileReference.parse("at://did:plc:abc/app.bsky.feed.post/123") == nil)

        let payload = """
        {
          "feed": [
            {
              "post": {
                "uri": "at://did:plc:author/app.bsky.feed.post/3n3ovdpzmy22v",
                "cid": "bafyreipost",
                "record": {
                  "text": "Play Minesweeper",
                  "embed": {
                    "$type": "app.bsky.embed.external",
                    "external": {
                      "uri": "https://tiles.mu.social/profile/author.example/post/3n3ovdpzmy22v",
                      "tile": {
                        "uri": "at://did:plc:izttpdp3l6vss5crelt5kcux/ing.dasl.masl/3mcjwwoqjqs2v",
                        "cid": "bafyreitilecid"
                      }
                    }
                  }
                }
              }
            }
          ]
        }
        """
        let store = PostManagementStore()
        store.ingest(Data(payload.utf8))
        let extracted = try #require(store.externalWebTiles["at://did:plc:author/app.bsky.feed.post/3n3ovdpzmy22v"])
        #expect(extracted.uri == "at://did:plc:izttpdp3l6vss5crelt5kcux/ing.dasl.masl/3mcjwwoqjqs2v")
        #expect(extracted.cid == "bafyreitilecid")
    }

    @Test("Decodes Minis directory pages and exposes Minis section in NativeTabLayout")
    func decodesMinisDirectoryAndLayout() throws {
        let json = """
        {
          "cursor": "page-2",
          "tiles": [
            {
              "uri": "at://did:plc:fivmz34azxgjafrk6ogns7k5/ing.dasl.masl/3n3mp4jg26k2v",
              "did": "did:plc:fivmz34azxgjafrk6ogns7k5",
              "handle": "mu.social",
              "rkey": "3n3mp4jg26k2v",
              "name": "mu advent",
              "description": "An advent calendar",
              "categories": ["games"],
              "fallbackUrl": "https://appmosphe.re/@mu.social/3n3mp4jg26k2v"
            }
          ]
        }
        """
        let page = try JSONDecoder().decode(WebTileDirectoryPage.self, from: Data(json.utf8))
        #expect(page.cursor == "page-2")
        #expect(page.tiles.count == 1)
        #expect(page.tiles[0].name == "mu advent")
        #expect(NativeTabLayout.defaultOrder.contains(.minis))
    }
}
