import Navigation
import SwiftUI

/// Persists one scene's navigation state and restores it when the window comes back.
///
/// Both the storage and the `onChange` that feeds it live here rather than in the shell: the
/// snapshot depends on every tab's path, so reading it in the shell's body would re-evaluate
/// the whole hierarchy on every push. Only this modifier's body does.
struct NavigationRestoration: ViewModifier {
    let router: SceneRouter

    @SceneStorage("navigationState") private var storedState: Data?
    @State private var didRestore = false

    func body(content: Content) -> some View {
        content
            .onAppear(perform: restore)
            .onChange(of: router.snapshot) { _, snapshot in
                storedState = try? JSONEncoder().encode(snapshot)
            }
    }

    private func restore() {
        guard !didRestore else { return }
        didRestore = true
        guard let storedState,
              let state = try? JSONDecoder().decode(NavigationState.self, from: storedState)
        else { return }
        router.restore(from: state)
    }
}

extension View {
    func restoresNavigation(with router: SceneRouter) -> some View {
        modifier(NavigationRestoration(router: router))
    }
}
