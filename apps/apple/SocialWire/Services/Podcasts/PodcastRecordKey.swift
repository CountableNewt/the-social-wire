import CryptoKit
import Foundation

/// Lowercase, unpadded RFC 4648 base32 of SHA-256 (52 characters), matching the web client.
enum PodcastRecordKey {
    private static let alphabet = Array("abcdefghijklmnopqrstuvwxyz234567")

    static func make(_ value: String) -> String {
        let digest = SHA256.hash(data: Data(value.utf8))
        var output = ""
        var buffer = 0, bits = 0
        for byte in digest {
            buffer = (buffer << 8) | Int(byte)
            bits += 8
            while bits >= 5 {
                output.append(alphabet[(buffer >> (bits - 5)) & 31])
                bits -= 5
            }
            buffer &= (1 << bits) - 1
        }
        if bits > 0 { output.append(alphabet[(buffer << (5 - bits)) & 31]) }
        return output
    }
}
