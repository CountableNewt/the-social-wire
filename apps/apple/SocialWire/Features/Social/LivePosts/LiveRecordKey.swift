import CryptoKit
import Foundation

/// Web `articleDraftRecordKey`: a TID derived from an operation ID and its creation time, so
/// the same live update keeps one record key across retries.
enum LiveRecordKey {
    static func make(operationID: String, createdAt: Date) -> String {
        let milliseconds = UInt64(max(1, createdAt.timeIntervalSince1970 * 1000))
        let digest = Array(SHA256.hash(data: Data(operationID.utf8)))
        let microOffset = ((UInt64(digest[0]) << 8) | UInt64(digest[1])) % 1000
        let clock = ((UInt64(digest[2]) << 8) | UInt64(digest[3])) & 1023
        var value = ((milliseconds * 1000 + microOffset) << 10) | clock
        let alphabet = Array("234567abcdefghijklmnopqrstuvwxyz")
        var result = ""
        for _ in 0..<13 {
            result.insert(alphabet[Int(value & 31)], at: result.startIndex)
            value >>= 5
        }
        return result
    }
}
