import SwiftUI

struct MacStreamChatView: View {
    @Environment(SocialWireAppModel.self) private var app
    let channel: MacStreamChannel
    @State private var chat = MacStreamChat()
    @State private var reconnecting = false
    @State private var text = ""
    @State private var pending: MacStreamChat.Outgoing?
    @State private var sending = false
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading) {
            HStack {
                Text("Stream Chat").font(.headline)
                Spacer()
                if let viewers = chat.viewers ?? channel.stream.viewers {
                    Label(viewers.formatted(), systemImage: "eye")
                }
            }
            if !reconnecting, let total = chat.totalSessions {
                Text("Playback Sessions: \(total)").font(.caption).foregroundStyle(.secondary)
            }
            if reconnecting { Text("Reconnecting…").foregroundStyle(.secondary) }
            Divider()
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    ForEach(chat.messages) { message in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Text(message.author).bold().lineLimit(1)
                                Spacer()
                                Text(message.created, style: .time).foregroundStyle(.secondary)
                            }
                            .font(.caption)
                            Text(message.text).textSelection(.enabled)
                        }
                    }
                }
            }
            .defaultScrollAnchor(.bottom)
            Divider()
            if let failure { Text(failure).foregroundStyle(.red) }
            HStack {
                TextField("Public Message", text: $text)
                    .onSubmit { send() }
                    .disabled(sending)
                Button("Send Message", systemImage: "paperplane", action: send)
                    .labelStyle(.iconOnly)
                    .disabled(sending || app.viewerDID == nil || text.isEmpty)
            }
        }
        .padding()
        .task { await listen() }
    }

    private func listen() async {
        while !Task.isCancelled {
            let socket = PDSNoRedirectSession.session.webSocketTask(with: channel.socket)
            socket.maximumMessageSize = 2 * 1024 * 1024
            socket.resume()
            await withTaskCancellationHandler {
                do {
                    while !Task.isCancelled {
                        let frame = try await socket.receive()
                        try Task.checkCancellation()
                        reconnecting = false
                        switch frame {
                        case .data(let data): chat.receive(data, streamer: channel.id)
                        case .string(let string): chat.receive(Data(string.utf8), streamer: channel.id)
                        @unknown default: continue
                        }
                    }
                } catch {
                    if !Task.isCancelled { reconnecting = true }
                }
            } onCancel: {
                socket.cancel(with: .goingAway, reason: nil)
            }
            socket.cancel(with: .goingAway, reason: nil)
            try? await Task.sleep(for: .seconds(3))
        }
    }

    private func send() {
        guard !sending, let viewer = app.viewerDID else { return }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if pending?.text != trimmed { pending = MacStreamChat.Outgoing(input: text, streamer: channel.id) }
        guard let pending else {
            failure = "Enter 1–300 characters, up to 3,000 bytes."
            return
        }
        failure = nil
        sending = true
        Task {
            defer { sending = false }
            do {
                _ = try await app.xrpc.createRecordOnce(collection: MacStreamChat.Outgoing.collection,
                                                       rkey: pending.key, record: pending.record, expectedViewer: viewer)
                self.pending = nil
                text = ""
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}
