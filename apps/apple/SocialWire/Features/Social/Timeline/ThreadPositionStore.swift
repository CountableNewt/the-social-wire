import ATProtoCore
import Feeds
import Foundation
import Observation

@MainActor
@Observable
final class ThreadPositionStore {
    private let source: any PostThreadSource
    @Observable
    final class PositionEntry {
        var value: (position: Int, total: Int)?
    }

    @ObservationIgnored private var positions: [String: PositionEntry] = [:]
    @ObservationIgnored private var loadingRootURIs: Set<String> = []
    @ObservationIgnored private var loadedRootURIs: Set<String> = []
    @ObservationIgnored private var retryAfter: [String: Date] = [:]
    private let now: () -> Date
    private let failureBackoff: TimeInterval = 30

    init(source: any PostThreadSource, now: @escaping () -> Date = { .now }) {
        self.source = source
        self.now = now
    }

    func position(for postURI: String) -> (position: Int, total: Int)? {
        entry(for: postURI).value
    }

    private func entry(for uri: String) -> PositionEntry {
        if let entry = positions[uri] { return entry }
        let entry = PositionEntry()
        positions[uri] = entry
        return entry
    }

    func load(for post: TimelinePost) async {
        guard post.replyCount > 0 || post.replyRootURI != nil else { return }

        let rootURI = post.replyRootURI ?? post.uri
        guard !loadedRootURIs.contains(rootURI),
              retryAfter[rootURI].map({ now() >= $0 }) ?? true,
              let uri = try? ATProtoCore.ATURI(rootURI),
              loadingRootURIs.insert(rootURI).inserted
        else { return }

        defer { loadingRootURIs.remove(rootURI) }

        do {
            let thread = try await source.thread(uri: uri)
            try Task.checkCancellation()
            retryAfter[rootURI] = nil
            guard let root = thread.entries.first(where: { $0.post.uri == rootURI }) else {
                loadedRootURIs.insert(rootURI)
                return
            }

            for entry in thread.entries {
                self.entry(for: entry.post.uri).value = nil
            }

            var authoredThread: [ThreadEntry] = []
            var chainContinuesAtDepth: [Int: Bool] = [:]
            for entry in thread.entries {
                let continuesChain: Bool
                if entry.post.uri == root.post.uri {
                    continuesChain = true
                } else {
                    continuesChain = entry.depth > root.depth
                        && chainContinuesAtDepth[entry.depth - 1] == true
                        && entry.post.author.did == root.post.author.did
                        && entry.replyingTo?.did == root.post.author.did
                }
                chainContinuesAtDepth[entry.depth] = continuesChain
                chainContinuesAtDepth = chainContinuesAtDepth.filter { $0.key <= entry.depth }
                if continuesChain { authoredThread.append(entry) }
            }
            let total = authoredThread.count
            guard total > 1 else {
                loadedRootURIs.insert(rootURI)
                return
            }

            for (index, entry) in authoredThread.enumerated() {
                self.entry(for: entry.post.uri).value = (position: index + 1, total: total)
            }
            loadedRootURIs.insert(rootURI)
        } catch is CancellationError {
        } catch {
            retryAfter[rootURI] = now().addingTimeInterval(failureBackoff)
        }
    }
}
