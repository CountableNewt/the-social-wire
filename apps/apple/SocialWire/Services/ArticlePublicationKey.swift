import CryptoKit
import Foundation

/// Matches the web editor's stable document key for a draft.
enum ArticlePublicationKey {
    static func make(draftID: String, createdAt: String) throws -> String {
        guard UUID(uuidString: draftID) != nil,
              let date = DateFormatters.date(from: createdAt) else {
            throw SocialWireError.badResponse("Invalid Article Draft Identity.")
        }
        let milliseconds = (date.timeIntervalSince1970 * 1_000).rounded(.down)
        guard milliseconds.isFinite, milliseconds > 0,
              milliseconds < Double((UInt64(1) << 53) / 1_000) else {
            throw SocialWireError.badResponse("Invalid Article Draft Creation Date.")
        }
        let digest = Array(SHA256.hash(data: Data(draftID.utf8)))
        let offset = (UInt64(digest[0]) << 8 | UInt64(digest[1])) % 1_000
        let clock = (UInt64(digest[2]) << 8 | UInt64(digest[3])) & 1_023
        let micros = UInt64(milliseconds) * 1_000 + offset
        guard micros < (UInt64(1) << 53) else {
            throw SocialWireError.badResponse("Invalid Article Draft Creation Date.")
        }
        var value = (micros << 10) | clock
        let alphabet = Array("234567abcdefghijklmnopqrstuvwxyz")
        var result = [Character](repeating: "2", count: 13)
        for index in stride(from: 12, through: 0, by: -1) {
            result[index] = alphabet[Int(value & 31)]
            value >>= 5
        }
        return String(result)
    }
}
