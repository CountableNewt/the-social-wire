import CryptoKit
import Foundation

/// Verifies DASL CIDv1 (multibase base32lower 'b', codec raw 0x55 or DRISL 0x71, SHA-256)
/// against fetched resource bytes for client-side defense-in-depth.
enum WebTileCIDVerifier {
    private static let alphabet: [UInt8: UInt8] = {
        var map: [UInt8: UInt8] = [:]
        let chars = Array("abcdefghijklmnopqrstuvwxyz234567".utf8)
        for (index, byte) in chars.enumerated() {
            map[byte] = UInt8(index)
        }
        return map
    }()

    static func expectedSHA256Digest(for cid: String) -> Data? {
        let trimmed = cid.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 10, trimmed.count <= 128, trimmed.first == "b" else { return nil }
        guard let decoded = decodeBase32Lower(trimmed.dropFirst()), decoded.count == 36 else { return nil }
        guard decoded[0] == 0x01,
              decoded[1] == 0x55 || decoded[1] == 0x71,
              decoded[2] == 0x12,
              decoded[3] == 0x20 else {
            return nil
        }
        return Data(decoded[4..<36])
    }

    static func verify(data: Data, matchesCID cid: String) -> Bool {
        guard let expected = expectedSHA256Digest(for: cid) else { return false }
        let actual = Data(SHA256.hash(data: data))
        return actual == expected
    }

    private static func decodeBase32Lower(_ input: Substring) -> [UInt8]? {
        var output: [UInt8] = []
        output.reserveCapacity((input.utf8.count * 5) / 8)
        var buffer: UInt32 = 0
        var bits = 0
        for byte in input.utf8 {
            guard let val = alphabet[byte] else { return nil }
            buffer = (buffer << 5) | UInt32(val)
            bits += 5
            if bits >= 8 {
                bits -= 8
                output.append(UInt8((buffer >> bits) & 0xff))
            }
        }
        if bits > 0 {
            let remainderMask = UInt32((1 << bits) - 1)
            if (buffer & remainderMask) != 0 { return nil }
        }
        return output
    }
}
