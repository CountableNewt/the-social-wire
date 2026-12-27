import SwiftUI

/// Keyboard-accessory control that turns the composer into a live-post update.
struct ComposerLivePostMenu: View {
    @Environment(\.socialTerms) private var terms
    @Environment(LivePostModel.self) private var model
    @State private var showsNewLivePost = false
    @State private var pendingEnd: LiveEvent?

    var body: some View {
        if LivePostModel.isEnabled {
            @Bindable var model = model
            Menu {
                Picker("Live \(terms.post.rawValue)", selection: $model.selectedEventURI) {
                    Label("Regular \(terms.post.rawValue)", systemImage: "square.and.pencil").tag(String?.none)
                    ForEach(model.activeEvents) { event in
                        Label(event.title, systemImage: "dot.radiowaves.left.and.right")
                            .tag(Optional(event.uri))
                    }
                }
                Button("New Live \(terms.post.rawValue)", systemImage: "plus") { showsNewLivePost = true }
                if let event = model.selectedEvent {
                    Button("End Live \(terms.post.rawValue)", systemImage: "stop.circle", role: .destructive) { pendingEnd = event }
                }
            } label: {
                Image(systemName: model.selectedEvent == nil ? "dot.radiowaves.left.and.right" : "dot.radiowaves.left.and.right.circle.fill")
                    .symbolEffect(.variableColor.iterative, isActive: model.selectedEvent != nil)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(.rect)
            }
            .accessibilityLabel("Live \(terms.post.rawValue)")
            .accessibilityValue(model.selectedEvent?.title ?? "Off")
            .sensoryFeedback(.selection, trigger: model.selectedEventURI)
            .task { await model.refresh() }
            .sheet(isPresented: $showsNewLivePost) { NewLivePostView() }
            .confirmationDialog(
                "End Live \(terms.post.rawValue)?",
                isPresented: Binding(get: { pendingEnd != nil }, set: { if !$0 { pendingEnd = nil } }),
                titleVisibility: .visible,
                presenting: pendingEnd
            ) { event in
                Button("End Live \(terms.post.rawValue)", role: .destructive) { Task { _ = await model.end(event) } }
            } message: { event in
                Text("No more updates can be published to “\(event.title)”.")
            }
        }
    }
}
