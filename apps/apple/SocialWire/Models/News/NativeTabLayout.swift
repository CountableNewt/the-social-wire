import Foundation

/// Device-local Apple navigation preferences, independent of synced web feed preferences.
struct NativeTabLayout: Codable, Equatable {
    static let storageKey = "the-social-wire.apple-tab-layout.v1"
    static let defaultOrder: [NewsRootSection] = [
        .readLater, .feeds, .lists, .social, .messages, .streams, .minis, .podcasts
    ]

    private(set) var order: [NewsRootSection]
    private(set) var hidden: Set<NewsRootSection>

    init(order: [NewsRootSection] = Self.defaultOrder, hidden: Set<NewsRootSection> = []) {
        var seen = Set<NewsRootSection>()
        self.order = (order + Self.defaultOrder).filter { seen.insert($0).inserted }
        self.hidden = hidden
    }

    init(data: Data) {
        self = (try? JSONDecoder().decode(Self.self, from: data)) ?? Self()
    }

    private enum CodingKeys: String, CodingKey { case order, hidden }

    init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let order = try container.decodeIfPresent([String].self, forKey: .order) ?? []
        let hidden = try container.decodeIfPresent([String].self, forKey: .hidden) ?? []
        self.init(
            order: order.compactMap(NewsRootSection.init(rawValue:)),
            hidden: Set(hidden.compactMap(NewsRootSection.init(rawValue:)))
        )
    }

    var data: Data { (try? JSONEncoder().encode(self)) ?? Data() }

    static var availableSections: [NewsRootSection] {
        defaultOrder.filter {
            switch $0 {
            case .podcasts: SocialWireAPIEnvironment.podcastsEnabled
            case .streams: SocialWireAPIEnvironment.streamplaceEnabled
            default: true
            }
        }
    }

    func visibleSections(available: [NewsRootSection]) -> [NewsRootSection] {
        let availableOrder = order.filter(available.contains)
        let visible = availableOrder.filter { !hidden.contains($0) }
        // A stale configuration must never leave the app with no destination.
        return visible.isEmpty ? Array(availableOrder.prefix(1)) : visible
    }

    mutating func setVisible(_ visible: Bool, section: NewsRootSection, available: [NewsRootSection]) {
        if visible {
            hidden.remove(section)
        } else if visibleSections(available: available).contains(section),
                  visibleSections(available: available).count > 1 {
            hidden.insert(section)
        }
    }

    mutating func reorder(_ sections: [NewsRootSection]) {
        self = Self(order: sections, hidden: hidden)
    }
}
