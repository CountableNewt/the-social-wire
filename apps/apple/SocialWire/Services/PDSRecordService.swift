import Foundation
import ReadStateCore

@MainActor
final class PDSRecordService {
    nonisolated static let folder = "app.thesocialwire.folder"
    nonisolated static let publicationPrefs = "app.thesocialwire.publicationPrefs"
    nonisolated static let preferences = "app.thesocialwire.preferences"
    nonisolated static let standardSiteSubscription = "site.standard.graph.subscription"
    nonisolated static let standardSiteRecommend = "site.standard.graph.recommend"
    nonisolated static let skyreaderFeedSubscription = "app.skyreader.feed.subscription"
    nonisolated static let latrSavedExternal = "link.latr.saved.external"
    nonisolated static let latrSavedItem = "link.latr.saved.item"
    nonisolated static let legacyLatrSavedExternal = "com.latr.saved.external"
    nonisolated static let legacyLatrSavedItem = "com.latr.saved.item"

    nonisolated static let legacyFolder = "com.thesocialwire.folder"
    nonisolated static let legacyPublicationPrefs = "com.thesocialwire.publicationPrefs"
    nonisolated static let legacyPreferences = "com.thesocialwire.preferences"

    nonisolated static let preferencesRKey = "self"

    private let xrpc: XRPCClient

    init(xrpc: XRPCClient) {
        self.xrpc = xrpc
    }

    private func allConfigurationRecords<Value: Codable & Sendable>(collection: String) async throws -> [RepoRecord<Value>] {
        var rows: [RepoRecord<Value>] = [], seen = Set<String>(), cursor: String?
        repeat {
            let page: ListRecordsResponse<Value> = try await xrpc.listRecords(repo: "", collection: collection, cursor: cursor, authorized: true)
            rows.append(contentsOf: page.records)
            cursor = page.cursor
            if let cursor, !seen.insert(cursor).inserted { throw SocialWireError.badResponse("Configuration Pagination Did Not Advance.") }
        } while cursor != nil
        return rows
    }

    func listFolders() async throws -> [RepoRecord<FolderRecord>] {
        let records: [RepoRecord<FolderRecord>] = try await allConfigurationRecords(collection: Self.folder)
        return records.sorted { ($0.value.sortOrder ?? 0, $0.value.name) < ($1.value.sortOrder ?? 0, $1.value.name) }
    }

    func createFolder(name: String) async throws -> RecordWriteResponseDTO {
        let record = FolderRecord(type: Self.folder, name: name, sortOrder: 0, createdAt: DateFormatters.string())
        let uri = try await xrpc.createRecord(collection: Self.folder, record: record)
        return RecordWriteResponseDTO(uri: uri, rkey: rkey(from: uri))
    }

    func updateFolder(
        rkey: String,
        existing: FolderRecord,
        name: String,
        icon: String?
    ) async throws {
        let record = FolderRecord(
            type: Self.folder,
            name: name,
            sortOrder: existing.sortOrder,
            icon: icon,
            iconImage: existing.iconImage,
            createdAt: existing.createdAt
        )
        try await xrpc.putRecord(collection: Self.folder, rkey: rkey, record: record)
    }

    func deleteFolder(rkey: String) async throws {
        try await xrpc.deleteRecord(collection: Self.folder, rkey: rkey)
    }

    func listPublicationPrefs() async throws -> [RepoRecord<PublicationPrefsRecord>] {
        try await allConfigurationRecords(collection: Self.publicationPrefs)
    }

    func upsertPublicationPrefs(publicationId: String, folderId: String?, existing: RepoRecord<PublicationPrefsRecord>?) async throws {
        let record = PublicationPrefsRecord(
            type: Self.publicationPrefs,
            publicationId: publicationId,
            folderId: folderId,
            sortOrder: existing?.value.sortOrder ?? 0,
            hidden: existing?.value.hidden ?? false,
            createdAt: existing?.value.createdAt ?? DateFormatters.string()
        )
        try await xrpc.putRecord(collection: Self.publicationPrefs, rkey: existing.map { rkey(from: $0.uri) } ?? DeterministicKeys.generateTID(), record: record)
    }

    func listPublicationSubscriptions() async throws -> [RepoRecord<PublicationSubscriptionRecord>] {
        try await allConfigurationRecords(collection: Self.standardSiteSubscription)
    }

    func createPublicationSubscription(publication: String, expectedViewer: String? = nil) async throws {
        try await xrpc.createRecord(
            collection: Self.standardSiteSubscription,
            record: PublicationSubscriptionRecord(type: Self.standardSiteSubscription, publication: publication),
            expectedViewer: expectedViewer
        )
    }

    func deletePublicationSubscription(rkey: String, expectedViewer: String? = nil) async throws {
        try await xrpc.deleteRecord(collection: Self.standardSiteSubscription, rkey: rkey, expectedViewer: expectedViewer)
    }

    func listSkyreaderSubscriptions(publicOnly: Bool = false) async throws -> [RepoRecord<SkyreaderFeedSubscriptionRecord>] {
        let skyreader = try await xrpc.skyreaderSubscriptions()
        if publicOnly { return try await skyreader.publicRecords() }
        let existing: [RepoRecord<SkyreaderFeedSubscriptionRecord>] = try await allConfigurationRecords(collection: Self.skyreaderFeedSubscription)
        let external = try await skyreader.records().map { row in
            RepoRecord(uri: row.uri, cid: row.cid, value: try JSONDecoder().decode(SkyreaderFeedSubscriptionRecord.self, from: JSONEncoder().encode(row.value)))
        }
        return existing + external
    }

    func createSkyreaderSubscription(feedURL: String, title: String?, siteURL: String? = nil, category: String? = nil, destination: SkyreaderFeedDestination = .privateSpace, expectedViewer: String? = nil) async throws {
        let now = DateFormatters.string()
        let record = SkyreaderFeedSubscriptionRecord(
            type: Self.skyreaderFeedSubscription,
            createdAt: now,
            updatedAt: now,
            feedUrl: feedURL,
            title: title,
            siteUrl: siteURL ?? URL(string: feedURL)?.host.map { "https://\($0)" },
            source: "the-social-wire",
            sourceType: "rss", category: category
        )
        let skyreader = try await xrpc.skyreaderSubscriptions()
        if let expectedViewer, expectedViewer != skyreader.client.did { throw ReadStateSyncFailure.accountChanged }
        try await skyreader.create(record, destination: destination)
    }

    func changeSkyreaderSubscription(uri: String, _ change: SkyreaderSubscriptions.Change) async throws {
        try await xrpc.skyreaderSubscriptions().change(uri: uri, change)
    }

    func listStandardSiteRecommendations() async throws -> [RepoRecord<StandardSiteRecommendRecord>] {
        var records: [RepoRecord<StandardSiteRecommendRecord>] = []
        var cursor: String?
        repeat {
            let page: ListRecordsResponse<StandardSiteRecommendRecord> = try await xrpc.listRecords(
                repo: "",
                collection: Self.standardSiteRecommend,
                cursor: cursor,
                authorized: true
            )
            records.append(contentsOf: page.records)
            cursor = page.cursor
        } while cursor != nil
        return records
    }

    func toggleStandardSiteRecommendation(documentURI: String, expectedViewer: String? = nil) async throws -> Bool {
        guard let normalizedDocument = StandardSiteRecommendationContract.documentURI(from: documentURI) else {
            throw SocialWireError.invalidATURI
        }
        let existing = try await listStandardSiteRecommendations().filter {
            $0.value.document == normalizedDocument
        }
        if !existing.isEmpty {
            for record in existing {
                try await xrpc.deleteRecord(
                    collection: Self.standardSiteRecommend,
                    rkey: rkey(from: record.uri),
                    expectedViewer: expectedViewer
                )
            }
            return false
        }

        try await xrpc.createRecord(
            collection: Self.standardSiteRecommend,
            record: StandardSiteRecommendRecord(
                type: Self.standardSiteRecommend,
                document: normalizedDocument,
                createdAt: DateFormatters.string()
            ),
            expectedViewer: expectedViewer
        )
        return true
    }

    func getPreferences() async throws -> RepoRecord<PreferencesRecord>? {
        let client = try await xrpc.personalSpaceClient()
        let result = try await client.getMigratedRecord(collection: Self.preferences, rkey: Self.preferencesRKey)
        if result.supported {
            guard let record = result.record else { return nil }
            let value = try JSONDecoder().decode(PreferencesRecord.self, from: JSONEncoder().encode(record.value))
            return RepoRecord(uri: record.uri, cid: record.cid, value: value)
        }
        return try await xrpc.authorizedRepoGetRecord(collection: Self.preferences, rkey: Self.preferencesRKey, expectedViewer: client.did)
    }

    func upsertReadLaterServicePreference(_ serviceId: String) async throws {
        try await upsertReadLaterPreference(serviceID: serviceId, sembleCollection: nil)
    }

    func upsertReadLaterPreference(
        serviceID: String,
        sembleCollection: SembleCollectionSummary?
    ) async throws {
        let expectedViewer = try await xrpc.currentDID()
        let current = try await getPreferences()
        let prev = current?.value
        let now = DateFormatters.string()
        var connections = prev?.readLaterConnections ?? [:]
        if serviceID == "semble", let sembleCollection {
            connections["semble"] = ReadLaterConnectionPreferenceRecord(
                connectedAt: now,
                collectionUri: sembleCollection.uri,
                collectionName: sembleCollection.name
            )
        }
        let record = PreferencesRecord(
            type: Self.preferences,
            readLaterService: serviceID,
            readLaterConnections: connections.isEmpty ? nil : connections,
            visibleFeeds: prev?.visibleFeeds,
            showWire: prev?.showWire,
            showCircle: prev?.showCircle,
            showFinance: prev?.showFinance,
            hideFinancePerformance: prev?.hideFinancePerformance,
            hideFinanceCrypto: prev?.hideFinanceCrypto,
            showSports: prev?.showSports,
            hideSportsScores: prev?.hideSportsScores,
            showToolsSection: prev?.showToolsSection,
            hiddenTools: prev?.hiddenTools,
            showSocial: prev?.showSocial,
            showPodcasts: prev?.showPodcasts,
            showTopLevelFeedUnreadCounts: prev?.showTopLevelFeedUnreadCounts,
            feedsWithUnreadCounts: prev?.feedsWithUnreadCounts,
            rssArticleOpenMode: prev?.rssArticleOpenMode,
            automaticallyMarkAsRead: prev?.automaticallyMarkAsRead,
            articleLabelPreferences: prev?.articleLabelPreferences,
            appleAppearance: prev?.appleAppearance,
            webAppearance: prev?.webAppearance,
            createdAt: prev?.createdAt ?? now,
            updatedAt: now
        )
        try await xrpc.putRecord(collection: Self.preferences, rkey: Self.preferencesRKey, record: record, expectedViewer: expectedViewer)
    }

    func upsertFeedDisplayPreferences(_ preferences: ReaderFeedPreferences) async throws {
        let expectedViewer = try await xrpc.currentDID()
        let current = try await getPreferences()
        let prev = current?.value
        let now = DateFormatters.string()
        let record = PreferencesRecord(
            type: Self.preferences,
            readLaterService: prev?.readLaterService,
            readLaterConnections: prev?.readLaterConnections,
            visibleFeeds: preferences.visibleFeeds.map(\.preferenceKey),
            showWire: prev?.showWire,
            showCircle: prev?.showCircle,
            showFinance: prev?.showFinance,
            hideFinancePerformance: prev?.hideFinancePerformance,
            hideFinanceCrypto: prev?.hideFinanceCrypto,
            showSports: prev?.showSports,
            hideSportsScores: prev?.hideSportsScores,
            showToolsSection: prev?.showToolsSection,
            hiddenTools: prev?.hiddenTools,
            showSocial: preferences.showSocial,
            showPodcasts: preferences.showPodcasts,
            showTopLevelFeedUnreadCounts: !preferences.feedsWithUnreadCounts.isEmpty,
            feedsWithUnreadCounts: preferences.feedsWithUnreadCounts.map(\.preferenceKey),
            rssArticleOpenMode: preferences.articleOpenMode.rawValue,
            automaticallyMarkAsRead: prev?.automaticallyMarkAsRead,
            articleLabelPreferences: prev?.articleLabelPreferences,
            appleAppearance: prev?.appleAppearance,
            webAppearance: prev?.webAppearance,
            createdAt: prev?.createdAt ?? now,
            updatedAt: now
        )
        try await xrpc.putRecord(
            collection: Self.preferences,
            rkey: Self.preferencesRKey,
            record: record, expectedViewer: expectedViewer
        )
    }

    func upsertArticleOpenMode(_ mode: ArticleOpenMode) async throws {
        let expectedViewer = try await xrpc.currentDID()
        let current = try await getPreferences()
        let prev = current?.value
        let now = DateFormatters.string()
        let record = PreferencesRecord(
            type: Self.preferences,
            readLaterService: prev?.readLaterService,
            readLaterConnections: prev?.readLaterConnections,
            visibleFeeds: prev?.visibleFeeds,
            showWire: prev?.showWire,
            showCircle: prev?.showCircle,
            showFinance: prev?.showFinance,
            hideFinancePerformance: prev?.hideFinancePerformance,
            hideFinanceCrypto: prev?.hideFinanceCrypto,
            showSports: prev?.showSports,
            hideSportsScores: prev?.hideSportsScores,
            showToolsSection: prev?.showToolsSection,
            hiddenTools: prev?.hiddenTools,
            showSocial: prev?.showSocial,
            showPodcasts: prev?.showPodcasts,
            showTopLevelFeedUnreadCounts: prev?.showTopLevelFeedUnreadCounts,
            feedsWithUnreadCounts: prev?.feedsWithUnreadCounts,
            rssArticleOpenMode: mode.rawValue,
            automaticallyMarkAsRead: prev?.automaticallyMarkAsRead,
            articleLabelPreferences: prev?.articleLabelPreferences,
            appleAppearance: prev?.appleAppearance,
            webAppearance: prev?.webAppearance,
            createdAt: prev?.createdAt ?? now,
            updatedAt: now
        )
        try await xrpc.putRecord(
            collection: Self.preferences,
            rkey: Self.preferencesRKey,
            record: record, expectedViewer: expectedViewer
        )
    }

    func upsertArticleLabelPreference(_ visibility: String, label: String) async throws -> PreferencesRecord {
        let expectedViewer = try await xrpc.currentDID()
        let current = try await getPreferences()
        let now = DateFormatters.string()
        var record = current?.value ?? PreferencesRecord(
            type: Self.preferences, readLaterService: nil, readLaterConnections: nil,
            visibleFeeds: nil, showWire: nil, showCircle: nil,
            showTopLevelFeedUnreadCounts: nil, feedsWithUnreadCounts: nil,
            rssArticleOpenMode: nil, createdAt: now, updatedAt: now
        )
        var preferences = record.articleLabelPreferences ?? [:]
        preferences[label] = visibility
        record.articleLabelPreferences = preferences
        record.updatedAt = now
        try await xrpc.putRecord(collection: Self.preferences, rkey: Self.preferencesRKey, record: record, expectedViewer: expectedViewer)
        return record
    }

    func upsertAppleAppearance(_ values: [String: JSONValue], onlyIfAbsent: Bool) async throws -> PreferencesRecord {
        let expectedViewer = try await xrpc.currentDID()
        let current = try await getPreferences()
        let now = DateFormatters.string()
        var record = current?.value ?? PreferencesRecord(
            type: Self.preferences, readLaterService: nil, readLaterConnections: nil,
            visibleFeeds: nil, showWire: nil, showCircle: nil,
            showTopLevelFeedUnreadCounts: nil, feedsWithUnreadCounts: nil,
            rssArticleOpenMode: nil, createdAt: now, updatedAt: now
        )
        if onlyIfAbsent, record.appleAppearance != nil { return record }
        record.appleAppearance = AppleAppearancePreferences(values: values).values
        record.updatedAt = now
        try await xrpc.putRecord(collection: Self.preferences, rkey: Self.preferencesRKey, record: record, expectedViewer: expectedViewer)
        return record
    }

    func listMergedLatrSaves(
        state: LatrSaveListState = .active,
        latrGateway: LatrGatewayClient? = nil
    ) async throws -> [MergedLatrSave] {
        _ = latrGateway
        return try await listMergedLatrSavesFromPDS(state: state)
    }

    private func listMergedLatrSavesFromPDS(state: LatrSaveListState) async throws -> [MergedLatrSave] {
        let externals = try await listAllLatrExternalRecords()
        let items = try await listAllLatrItemRecords()
        return Self.filterMergedLatrSavesByState(
            Self.merge(externals: externals, items: items),
            state: state
        )
    }

    private func listAllLatrExternalRecords() async throws -> [RepoRecord<LatrSavedExternalRecord>] {
        var rows: [RepoRecord<LatrSavedExternalRecord>] = []
        for collection in [Self.latrSavedExternal, Self.legacyLatrSavedExternal] {
            rows.append(contentsOf: try await listParsedLatrExternalRecords(collection: collection))
        }
        return rows
    }

    private func listAllLatrItemRecords() async throws -> [RepoRecord<LatrSavedItemRecord>] {
        var rows: [RepoRecord<LatrSavedItemRecord>] = []
        for collection in [Self.latrSavedItem, Self.legacyLatrSavedItem] {
            rows.append(contentsOf: try await listParsedLatrItemRecords(collection: collection))
        }
        return rows
    }

    private func listParsedLatrItemRecords(collection: String) async throws -> [RepoRecord<LatrSavedItemRecord>] {
        var rows: [RepoRecord<LatrSavedItemRecord>] = []
        var cursor: String?
        repeat {
            let page = try await xrpc.listAuthorizedGenericRecords(collection: collection, cursor: cursor)
            for record in page.records {
                if let parsed = LatrRecordParsing.parseItem(record) {
                    rows.append(parsed)
                }
            }
            cursor = page.cursor
        } while cursor != nil
        return rows
    }

    private func listParsedLatrExternalRecords(collection: String) async throws -> [RepoRecord<LatrSavedExternalRecord>] {
        var rows: [RepoRecord<LatrSavedExternalRecord>] = []
        var cursor: String?
        repeat {
            let page = try await xrpc.listAuthorizedGenericRecords(collection: collection, cursor: cursor)
            for record in page.records {
                if let parsed = LatrRecordParsing.parseExternal(record) {
                    rows.append(parsed)
                }
            }
            cursor = page.cursor
        } while cursor != nil
        return rows
    }

    func saveURLToLatr(_ url: URL, title: String?) async throws {
        let normalized = PublicURLNormalizer.normalizeHttpURLToHTTPS(url.absoluteString)
        let externalRkey = DeterministicKeys.latrExternalRKey(normalizedURL: normalized)
        let subjectURI = "at://\(try await currentDID())/\(Self.latrSavedExternal)/\(externalRkey)"
        let itemRkey = DeterministicKeys.latrItemRKey(subjectURI: subjectURI)
        let now = DateFormatters.string()
        let external = LatrSavedExternalRecord(
            type: Self.latrSavedExternal,
            url: normalized,
            normalizedUrl: normalized,
            fingerprint: DeterministicKeys.latrFingerprint(normalizedURL: normalized),
            createdAt: now,
            title: title,
            site: URL(string: normalized)?.host
        )
        let item = LatrSavedItemRecord(type: Self.latrSavedItem, subjectUri: subjectURI, savedAt: now, state: "unread")
        try await xrpc.putRecord(collection: Self.latrSavedExternal, rkey: externalRkey, record: external)
        try await xrpc.putRecord(collection: Self.latrSavedItem, rkey: itemRkey, record: item)
    }

    func archiveLatrExternal(normalizedURL: String) async throws {
        try await updateLatrExternalState(normalizedURL: normalizedURL, state: "archived")
    }

    func updateLatrSaveState(_ save: MergedLatrSave, state: String) async throws {
        guard let subjectUri = save.subjectUri else {
            throw SocialWireError.badResponse("Missing L@tr subject URI.")
        }
        let trimmedTitle = save.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let previewTitle: String? = trimmedTitle.isEmpty || trimmedTitle == subjectUri ? nil : trimmedTitle
        let itemCollection = Self.latrSavedItemCollection(forRecordURI: itemURI(for: save))
        let record = LatrSavedItemRecord(
            type: itemCollection,
            subjectUri: subjectUri,
            savedAt: save.savedAt,
            state: state,
            tags: nil,
            note: nil,
            lastOpenedAt: nil,
            linkedWebUrl: save.linkedWebUrl,
            previewTitle: previewTitle,
            previewExcerpt: save.excerpt,
            previewSite: save.site,
            previewImage: save.image,
            previewAuthor: save.author
        )
        try await xrpc.putRecord(collection: itemCollection, rkey: save.itemRkey, record: record)
    }

    func deleteLatrSave(_ save: MergedLatrSave) async throws {
        let itemCollection = Self.latrSavedItemCollection(forRecordURI: itemURI(for: save))
        try await xrpc.deleteRecord(collection: itemCollection, rkey: save.itemRkey)
        if case .external(let external) = save {
            let externalCollection = Self.latrSavedExternalCollection(forRecordURI: external.externalUri)
            try await xrpc.deleteRecord(collection: externalCollection, rkey: external.externalRkey)
        }
    }

    private func itemURI(for save: MergedLatrSave) -> String {
        switch save {
        case .external(let external): external.itemUri
        case .native(let native): native.itemUri
        }
    }

    func deleteLatrExternal(normalizedURL: String) async throws {
        let externalRkey = DeterministicKeys.latrExternalRKey(normalizedURL: normalizedURL)
        let subjectURI = "at://\(try await currentDID())/\(Self.latrSavedExternal)/\(externalRkey)"
        try await xrpc.deleteRecord(collection: Self.latrSavedItem, rkey: DeterministicKeys.latrItemRKey(subjectURI: subjectURI))
        try await xrpc.deleteRecord(collection: Self.latrSavedExternal, rkey: externalRkey)
    }

    private func updateLatrExternalState(normalizedURL: String, state: String) async throws {
        let externalRkey = DeterministicKeys.latrExternalRKey(normalizedURL: normalizedURL)
        let subjectURI = "at://\(try await currentDID())/\(Self.latrSavedExternal)/\(externalRkey)"
        let item = LatrSavedItemRecord(type: Self.latrSavedItem, subjectUri: subjectURI, savedAt: DateFormatters.string(), state: state)
        try await xrpc.putRecord(collection: Self.latrSavedItem, rkey: DeterministicKeys.latrItemRKey(subjectURI: subjectURI), record: item)
    }

    private func currentDID() async throws -> String {
        try await xrpc.currentDID()
    }

    nonisolated static func filterMergedLatrSavesByState(_ rows: [MergedLatrSave], state: LatrSaveListState) -> [MergedLatrSave] {
        rows.filter { row in
            let itemState = row.state ?? "unread"
            switch state {
            case .all:
                return true
            case .archived:
                return itemState == "archived"
            case .active:
                return itemState != "archived"
            }
        }
    }

    nonisolated static func mergeLatrSaveMetadata(
        external: LatrSavedExternalRecord?,
        item: LatrSavedItemRecord
    ) -> LatrSaveMetadata {
        func trimmed(_ value: String?) -> String? {
            guard let value else { return nil }
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }

        return LatrSaveMetadata(
            title: trimmed(external?.title) ?? trimmed(item.previewTitle),
            excerpt: trimmed(external?.excerpt) ?? trimmed(item.previewExcerpt),
            image: trimmed(external?.image) ?? trimmed(item.previewImage),
            site: trimmed(external?.site) ?? trimmed(item.previewSite),
            author: trimmed(external?.author) ?? trimmed(item.previewAuthor),
            publishedAt: trimmed(external?.publishedAt),
            language: trimmed(external?.language),
            linkedWebUrl: trimmed(item.linkedWebUrl)
        )
    }

    nonisolated static func latrSavedItemCollection(forRecordURI uri: String) -> String {
        if uri.contains("/\(Self.legacyLatrSavedItem)/") {
            return Self.legacyLatrSavedItem
        }
        return Self.latrSavedItem
    }

    nonisolated static func latrSavedExternalCollection(forRecordURI uri: String) -> String {
        if uri.contains("/\(Self.legacyLatrSavedExternal)/") {
            return Self.legacyLatrSavedExternal
        }
        return Self.latrSavedExternal
    }

    nonisolated static func externalRkey(from subjectUri: String) -> String? {
        for collection in [Self.latrSavedExternal, Self.legacyLatrSavedExternal] {
            let marker = "/\(collection)/"
            guard let markerRange = subjectUri.range(of: marker) else { continue }
            return String(subjectUri[markerRange.upperBound...])
        }
        return nil
    }

    nonisolated static func merge(externals: [RepoRecord<LatrSavedExternalRecord>], items: [RepoRecord<LatrSavedItemRecord>]) -> [MergedLatrSave] {
        let externalByRkey = Dictionary(
            externals.map { (rkey(from: $0.uri), $0) },
            uniquingKeysWith: { current, _ in current }
        )
        var rows: [MergedLatrSave] = []

        for item in items {
            guard let externalRkey = externalRkey(from: item.value.subjectUri) else {
                let metadata = mergeLatrSaveMetadata(external: nil, item: item.value)
                rows.append(.native(MergedLatrNativeSave(
                    savedAt: item.value.savedAt,
                    itemRkey: rkey(from: item.uri),
                    itemUri: item.uri,
                    subjectUri: item.value.subjectUri,
                    state: item.value.state,
                    lastOpenedAt: item.value.lastOpenedAt,
                    title: metadata.title,
                    excerpt: metadata.excerpt,
                    url: metadata.linkedWebUrl,
                    image: metadata.image,
                    site: metadata.site,
                    author: metadata.author,
                    publishedAt: metadata.publishedAt,
                    language: metadata.language,
                    linkedWebUrl: metadata.linkedWebUrl,
                    rowSubtitle: latrRowSubtitle(
                        site: metadata.site,
                        previewURL: metadata.linkedWebUrl,
                        author: metadata.author,
                        publishedAt: metadata.publishedAt,
                        savedAt: item.value.savedAt
                    )
                )))
                continue
            }
            guard let external = externalByRkey[externalRkey] else { continue }
            let metadata = mergeLatrSaveMetadata(external: external.value, item: item.value)
            rows.append(.external(MergedLatrExternalSave(
                normalizedUrl: external.value.normalizedUrl,
                url: external.value.url,
                savedAt: item.value.savedAt,
                externalRkey: externalRkey,
                itemRkey: rkey(from: item.uri),
                externalUri: external.uri,
                itemUri: item.uri,
                subjectUri: item.value.subjectUri,
                state: item.value.state,
                lastOpenedAt: item.value.lastOpenedAt,
                title: metadata.title,
                excerpt: metadata.excerpt,
                image: metadata.image,
                site: metadata.site,
                author: metadata.author,
                publishedAt: metadata.publishedAt,
                language: metadata.language,
                linkedWebUrl: metadata.linkedWebUrl,
                rowSubtitle: latrRowSubtitle(
                    site: metadata.site,
                    previewURL: external.value.url,
                    author: metadata.author,
                    publishedAt: metadata.publishedAt,
                    savedAt: item.value.savedAt
                )
            )))
        }

        return rows.sorted { $0.savedAt > $1.savedAt }
    }

    nonisolated static func mergeFromGatewayItems(_ items: [RepoRecord<LatrSavedItemRecord>]) -> [MergedLatrSave] {
        var rows: [MergedLatrSave] = []

        for item in items {
            guard let externalRkey = externalRkey(from: item.value.subjectUri) else {
                let metadata = mergeLatrSaveMetadata(external: nil, item: item.value)
                rows.append(.native(MergedLatrNativeSave(
                    savedAt: item.value.savedAt,
                    itemRkey: rkey(from: item.uri),
                    itemUri: item.uri,
                    subjectUri: item.value.subjectUri,
                    state: item.value.state,
                    lastOpenedAt: item.value.lastOpenedAt,
                    title: metadata.title,
                    excerpt: metadata.excerpt,
                    url: metadata.linkedWebUrl,
                    image: metadata.image,
                    site: metadata.site,
                    author: metadata.author,
                    publishedAt: metadata.publishedAt,
                    language: metadata.language,
                    linkedWebUrl: metadata.linkedWebUrl,
                    rowSubtitle: latrRowSubtitle(
                        site: metadata.site,
                        previewURL: metadata.linkedWebUrl,
                        author: metadata.author,
                        publishedAt: metadata.publishedAt,
                        savedAt: item.value.savedAt
                    )
                )))
                continue
            }

            let linked = item.value.linkedWebUrl?.trimmingCharacters(in: .whitespacesAndNewlines)
            let metadata = mergeLatrSaveMetadata(external: nil, item: item.value)
            rows.append(.external(MergedLatrExternalSave(
                normalizedUrl: linked ?? item.value.subjectUri,
                url: linked ?? item.value.subjectUri,
                savedAt: item.value.savedAt,
                externalRkey: externalRkey,
                itemRkey: rkey(from: item.uri),
                externalUri: item.value.subjectUri,
                itemUri: item.uri,
                subjectUri: item.value.subjectUri,
                state: item.value.state,
                lastOpenedAt: item.value.lastOpenedAt,
                title: metadata.title,
                excerpt: metadata.excerpt,
                image: metadata.image,
                site: metadata.site,
                author: metadata.author,
                publishedAt: metadata.publishedAt,
                language: metadata.language,
                linkedWebUrl: metadata.linkedWebUrl,
                rowSubtitle: latrRowSubtitle(
                    site: metadata.site,
                    previewURL: linked ?? item.value.subjectUri,
                    author: metadata.author,
                    publishedAt: metadata.publishedAt,
                    savedAt: item.value.savedAt
                )
            )))
        }

        return rows.sorted { $0.savedAt > $1.savedAt }
    }

    nonisolated private static func latrRowSubtitle(
        site: String?,
        previewURL: String?,
        author: String?,
        publishedAt: String?,
        savedAt: String
    ) -> String {
        EntryDisplayDate.savedLinkRowSubtitle(
            site: site,
            previewHost: previewURL.flatMap(URL.init(string:))?.host,
            author: author,
            publishedAt: publishedAt,
            savedAt: savedAt
        )
    }
}
