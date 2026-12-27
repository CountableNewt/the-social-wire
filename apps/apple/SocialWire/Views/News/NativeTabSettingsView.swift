import SwiftUI

struct NativeTabSettingsView: View {
    @AppStorage(NativeTabLayout.storageKey) private var layoutData = Data()

    private var layout: NativeTabLayout { NativeTabLayout(data: layoutData) }
    private var available: [NewsRootSection] { NativeTabLayout.availableSections }
    private var sections: [NewsRootSection] { layout.order.filter(available.contains) }

    var body: some View {
        List {
            Section {
                ForEach(sections) { section in
                    Toggle(isOn: Binding(
                        get: { layout.visibleSections(available: available).contains(section) },
                        set: { visible in
                            var updated = layout
                            updated.setVisible(visible, section: section, available: available)
                            layoutData = updated.data
                        }
                    )) {
                        Label { Text(section.title) } icon: { Image(systemName: section.systemImage) }
                    }
                    .disabled(layout.visibleSections(available: available) == [section])
                    .accessibilityIdentifier("native-tab-toggle-\(section.rawValue)")
                }
                .onMove { source, destination in
                    var reordered = sections
                    reordered.move(fromOffsets: source, toOffset: destination)
                    var updated = layout
                    // Retain unavailable feature tabs so a later build restores their preferences.
                    var iterator = reordered.makeIterator()
                    updated.reorder(layout.order.map { section in
                        available.contains(section) ? iterator.next() ?? section : section
                    })
                    layoutData = updated.data
                }
            } header: {
                Text("Tabs On This Device")
            } footer: {
                Text("Drag to reorder tabs and turn off the ones you don't use. Keep at least one tab visible. This layout is saved on this device and does not change your web layout.")
            }

            Section {
                Button("Restore Default Tabs", systemImage: "arrow.counterclockwise") {
                    layoutData = NativeTabLayout().data
                }
            }
        }
        .navigationTitle("Customize Tabs")
#if os(iOS)
        .environment(\.editMode, .constant(.active))
#endif
    }
}
