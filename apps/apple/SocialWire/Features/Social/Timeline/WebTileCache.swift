import Feeds
import Foundation

/// Caches validated Web Tile manifests and CID-verified resource blobs for one signed-in viewer.
actor WebTileCache {
    typealias TileLookup = @Sendable (WebTileReference) async throws -> WebTileSocialMetadata?
    typealias ResourceLookup = @Sendable (_ did: String, _ cid: String) async throws -> Data

    private let lookupTile: TileLookup
    private let lookupResource: ResourceLookup
    private var tileCache: [WebTileReference: WebTileSocialMetadata?] = [:]
    private var inFlightTiles: [WebTileReference: Task<WebTileSocialMetadata?, Never>] = [:]
    private var blobCache: [String: Data] = [:]
    private var blobOrder: [String] = []
    private var blobCacheBytes = 0
    private var inFlightBlobs: [String: Task<Data?, Never>] = [:]

    private let maxBlobCacheBytes = 24 * 1024 * 1024
    private let maxSingleCachedBlobBytes = 2 * 1024 * 1024

    init(lookupTile: @escaping TileLookup, lookupResource: @escaping ResourceLookup) {
        self.lookupTile = lookupTile
        self.lookupResource = lookupResource
    }

    func metadata(for reference: WebTileReference) async -> WebTileSocialMetadata? {
        if let cached = tileCache[reference] {
            return cached
        }
        if let existing = inFlightTiles[reference] {
            return await existing.value
        }
        let lookup = lookupTile
        let task = Task<WebTileSocialMetadata?, Never> {
            try? await lookup(reference)
        }
        inFlightTiles[reference] = task
        let result = await task.value
        inFlightTiles[reference] = nil
        tileCache[reference] = result
        return result
    }

    func resource(did: String, cid: String) async -> Data? {
        let key = "\(did)|\(cid)"
        if let cached = blobCache[key] {
            return cached
        }
        if let existing = inFlightBlobs[key] {
            return await existing.value
        }
        let lookup = lookupResource
        let task = Task<Data?, Never> {
            guard let data = try? await lookup(did, cid),
                  WebTileCIDVerifier.verify(data: data, matchesCID: cid) else {
                return nil
            }
            return data
        }
        inFlightBlobs[key] = task
        let result = await task.value
        inFlightBlobs[key] = nil
        if let result, result.count <= maxSingleCachedBlobBytes {
            storeBlob(result, forKey: key)
        }
        return result
    }

    private func storeBlob(_ data: Data, forKey key: String) {
        if blobCache[key] != nil { return }
        while blobCacheBytes + data.count > maxBlobCacheBytes, !blobOrder.isEmpty {
            let evicted = blobOrder.removeFirst()
            if let old = blobCache.removeValue(forKey: evicted) {
                blobCacheBytes -= old.count
            }
        }
        blobCache[key] = data
        blobOrder.append(key)
        blobCacheBytes += data.count
    }
}
