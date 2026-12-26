import Foundation

struct MacStreamChat {
    struct Message: Identifiable, Equatable {
        let id: String
        let author: String
        let text: String
        let created: Date

        init?(_ item: [String: JSONValue], streamer: String) {
            guard item["$type"]?.string == "place.stream.chat.defs#messageView",
                  let author = item["author"]?.object, let did = author["did"]?.string,
                  MacStreamChannel.validDID(did), let handle = author["handle"]?.string,
                  let uri = item["uri"]?.string, uri.hasPrefix("at://\(did)/place.stream.chat.message/"),
                  let record = item["record"]?.object, record["$type"]?.string == "place.stream.chat.message",
                  record["streamer"]?.string == streamer, let text = record["text"]?.string,
                  text.utf8.count <= 3000, let timestamp = record["createdAt"]?.string,
                  let created = DateFormatters.date(from: timestamp) else { return nil }
            self.id = uri
            self.author = author["displayName"]?.string ?? handle
            self.text = text
            self.created = created
        }
    }

    struct Outgoing {
        static let collection = "place.stream.chat.message"
        let text: String
        let key: String
        let record: [String: JSONValue]

        init?(input: String, streamer: String) {
            let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty, text.count <= 300, text.utf8.count <= 3000,
                  MacStreamChannel.validDID(streamer) else { return nil }
            let date = Date()
            self.text = text
            key = LiveRecordKey.make(operationID: UUID().uuidString, createdAt: date)
            record = ["$type": .string(Self.collection), "streamer": .string(streamer),
                      "text": .string(text), "createdAt": .string(DateFormatters.string(from: date))]
        }
    }

    private(set) var messages = [Message]()
    private(set) var viewers: Int?
    private(set) var totalSessions: Int?
    private var streamURI: String?

    mutating func receive(_ data: Data, streamer: String) {
        guard let frame = try? JSONDecoder().decode(JSONValue.self, from: data) else { return }
        var byURI = Dictionary(uniqueKeysWithValues: messages.map { ($0.id, $0) })
        for value in frame.array ?? [frame] {
            guard let item = value.object else { continue }
            switch item["$type"]?.string {
            case "place.stream.livestream#viewerCount":
                if case let .number(count) = item["count"], count >= 0, let exact = Int(exactly: count) {
                    viewers = exact
                    totalSessions = nil
                    if case let .number(total) = item["total"], total >= 0 { totalSessions = Int(exactly: total) }
                }
            case "place.stream.livestream#livestreamView":
                guard let uri = item["uri"]?.string, uri.hasPrefix("at://\(streamer)/place.stream.livestream/"),
                      item["record"]?.object?["$type"]?.string == "place.stream.livestream",
                      item["cid"]?.string != nil else { continue }
                if let streamURI, streamURI != uri {
                    byURI.removeAll()
                    viewers = nil
                    totalSessions = nil
                }
                streamURI = uri
            default:
                if let message = Message(item, streamer: streamer) { byURI[message.id] = message }
            }
        }
        messages = Array(byURI.values.sorted { ($0.created, $0.id) < ($1.created, $1.id) }.suffix(200))
    }
}
