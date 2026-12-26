import Foundation
import Observation

@MainActor
@Observable
final class ModeratedAccountsModel {
    let list: ModeratedAccountList
    private(set) var accounts: [ModeratedAccount] = []
    private(set) var isLoading = false
    private(set) var didFail = false
    private(set) var cursor: String?
    @ObservationIgnored private var hasLoaded = false

    init(list: ModeratedAccountList) {
        self.list = list
    }

    func load(request: @escaping AppServices.AppViewRequest) async {
        guard !hasLoaded else { return }
        await fetch(replacing: true, request: request)
    }

    func refresh(request: @escaping AppServices.AppViewRequest) async {
        await fetch(replacing: true, request: request)
    }

    func loadMore(request: @escaping AppServices.AppViewRequest) async {
        guard cursor != nil else { return }
        await fetch(replacing: false, request: request)
    }

    func reversal(for account: ModeratedAccount) -> SocialModerationAction? {
        switch list {
        case .muted: .unmuteAccount(did: account.did)
        case .blocked: account.viewer?.blocking.map { .unblockAccount(did: account.did, blockingURI: $0) }
        }
    }

    func remove(_ account: ModeratedAccount) {
        accounts.removeAll { $0.did == account.did }
    }

    private func fetch(replacing: Bool, request: AppServices.AppViewRequest) async {
        guard !isLoading else { return }
        isLoading = true
        didFail = false
        defer { isLoading = false }
        do {
            var query = ["limit": "50"]
            if !replacing, let cursor { query["cursor"] = cursor }
            let page = try JSONDecoder().decode(Page.self, from: try await request(list.method, query))
            let loaded = page.mutes ?? page.blocks ?? []
            let known = replacing ? [] : Set(accounts.map(\.did))
            accounts = (replacing ? [] : accounts) + loaded.filter { !known.contains($0.did) }
            // A repeated cursor would load the same page forever.
            cursor = page.cursor == query["cursor"] ? nil : page.cursor
            hasLoaded = true
        } catch {
            guard !Task.isCancelled else { return }
            didFail = true
        }
    }
}

private extension ModeratedAccountsModel {
    struct Page: Decodable {
        let cursor: String?
        let mutes: [ModeratedAccount]?
        let blocks: [ModeratedAccount]?
    }
}
