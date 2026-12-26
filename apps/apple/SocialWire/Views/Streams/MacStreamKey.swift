import Foundation
import P256K

/// Keep the scalar in P256K's protected storage. Only Registration crosses the network boundary.
struct MacStreamKey {
    struct Registration: Equatable {
        static let collection = "place.stream.key"
        let viewer: String
        let key: String
        let record: [String: JSONValue]

        @MainActor
        func publish(using xrpc: XRPCClient) async throws {
            _ = try await xrpc.createRecordOnce(collection: Self.collection, rkey: key,
                                                record: record, expectedViewer: viewer)
        }
    }

    let registration: Registration
    private let privateKey: P256K.Signing.PrivateKey

    init(viewer: String, now: Date = Date(), scalar: Data? = nil) throws {
        guard MacStreamChannel.validDID(viewer) else { throw SocialWireError.notAuthenticated }
        if let scalar {
            privateKey = try P256K.Signing.PrivateKey(dataRepresentation: scalar, format: .compressed)
        } else {
            privateKey = try P256K.Signing.PrivateKey(format: .compressed)
        }
        // The secp256k1-pub multicodec is 0xe7, encoded as a two-byte unsigned varint.
        var publicBytes = Data([0xe7, 0x01])
        publicBytes.append(privateKey.publicKey.dataRepresentation)
        registration = Registration(
            viewer: viewer, key: LiveRecordKey.make(operationID: UUID().uuidString, createdAt: now),
            record: ["$type": .string(Registration.collection),
                     "signingKey": .string("did:key:" + Self.multibase(publicBytes)),
                     "createdAt": .string(DateFormatters.string(from: now)),
                     "createdBy": .string("The Social Wire")]
        )
    }

    /// Streamplace's encoder expects base58btc of the raw scalar followed by the owner's UTF-8 DID.
    func encoderSecret() -> String {
        var scalar = privateKey.dataRepresentation
        defer { scalar.resetBytes(in: scalar.indices) }
        var bytes = Data(capacity: scalar.count + registration.viewer.utf8.count)
        defer { bytes.resetBytes(in: bytes.indices) }
        bytes.append(scalar)
        bytes.append(contentsOf: registration.viewer.utf8)
        return Self.multibase(bytes)
    }

    private static func multibase(_ bytes: Data) -> String {
        let alphabet = Array("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".utf8)
        let zeroes = bytes.prefix(while: { $0 == 0 }).count
        var digits = Data()
        digits.reserveCapacity(bytes.count * 2)
        defer { digits.resetBytes(in: digits.indices) }
        for byte in bytes.dropFirst(zeroes) {
            var carry = Int(byte)
            for index in digits.indices {
                carry += Int(digits[index]) * 256
                digits[index] = UInt8(carry % 58)
                carry /= 58
            }
            while carry != 0 {
                digits.append(UInt8(carry % 58))
                carry /= 58
            }
        }
        var output = Data("z".utf8)
        output.reserveCapacity(1 + zeroes + digits.count)
        defer { output.resetBytes(in: output.indices) }
        output.append(contentsOf: repeatElement(alphabet[0], count: zeroes))
        for digit in digits.reversed() { output.append(alphabet[Int(digit)]) }
        return String(decoding: output, as: UTF8.self)
    }
}
