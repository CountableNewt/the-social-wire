import Foundation

/// Per-owner list of linked delegated accounts, matching web's
/// `the-social-wire.brand-accounts.v1:<ownerDid>` registry.
struct DelegatedAccountRegistry {
    static let prefix = "the-social-wire.brand-accounts.v1:"
    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    func accounts(ownerDID: String) -> [DelegatedAccountRecord] {
        guard let data = defaults.data(forKey: Self.prefix + ownerDID),
              let records = try? JSONDecoder().decode([DelegatedAccountRecord].self, from: data)
        else { return [] }
        var seen = Set<String>()
        return records.filter { $0.did != ownerDID && seen.insert($0.did).inserted }
    }

    /// One session exists per delegated DID, so another personal owner cannot share it.
    func owner(of did: String) -> String? {
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(Self.prefix) {
            let owner = String(key.dropFirst(Self.prefix.count))
            if accounts(ownerDID: owner).contains(where: { $0.did == did }) { return owner }
        }
        return nil
    }

    func add(_ record: DelegatedAccountRecord, ownerDID: String, replacing expected: DelegatedAccountRecord? = nil) throws {
        guard record.did != ownerDID else { throw DelegatedAccountError.personalAccount }
        if let owner = owner(of: record.did), owner != ownerDID { throw DelegatedAccountError.linkedElsewhere }
        let records = accounts(ownerDID: ownerDID)
        if let expected, expected.did != record.did || !records.contains(expected) {
            throw DelegatedAccountError.linkChanged
        }
        save(records.filter { $0.did != record.did } + [record], ownerDID: ownerDID)
    }

    func remove(did: String, ownerDID: String) {
        save(accounts(ownerDID: ownerDID).filter { $0.did != did }, ownerDID: ownerDID)
    }

    private func save(_ records: [DelegatedAccountRecord], ownerDID: String) {
        defaults.set(try? JSONEncoder().encode(records), forKey: Self.prefix + ownerDID)
    }
}
