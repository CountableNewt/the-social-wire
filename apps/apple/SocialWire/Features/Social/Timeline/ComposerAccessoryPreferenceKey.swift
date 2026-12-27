import SwiftUI

struct ComposerAccessoryPreferenceKey: PreferenceKey {
    static var defaultValue: AnyView? { nil }

    static func reduce(value: inout AnyView?, nextValue: () -> AnyView?) {
        if let next = nextValue() {
            value = next
        }
    }
}
