import SwiftUI

/// Upcoming and past Skej schedules for the personal account.
struct ScheduledPostsView: View {
    @Environment(\.socialTerms) private var terms
    @Environment(SchedulingModel.self) private var model
    @State private var showsNewPost = false
    @State private var rescheduling: SkejScheduleSummary?
    @State private var canceling: SkejScheduleSummary?

    var body: some View {
        Group {
            switch model.connection {
            case .unknown where model.isLoading:
                ProgressView("Loading Schedule").frame(maxWidth: .infinity, maxHeight: .infinity)
            case .disconnected:
                SchedulingConnectionView()
            default:
                list
            }
        }
        .navigationTitle("Scheduled \(terms.posts)")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Schedule \(terms.post.rawValue)", systemImage: "plus") { showsNewPost = true }
                    .disabled(model.connection != .connected)
            }
        }
        .sheet(isPresented: $showsNewPost) { NewScheduledPostView() }
        .modifier(ScheduledItemPresentations(rescheduling: $rescheduling, canceling: $canceling))
        .task { await model.refresh() }
        .refreshable { await model.refresh() }
    }

    private var list: some View {
        List {
            if model.upcoming.isEmpty && model.history.isEmpty {
                ContentUnavailableView("Nothing Scheduled", systemImage: "clock",
                                       description: Text("\(terms.posts) you schedule will appear here."))
                    .listRowBackground(Color.clear)
            }
            if !model.upcoming.isEmpty {
                Section("Upcoming") { rows(model.upcoming) }
            }
            if !model.history.isEmpty {
                Section("History") { rows(model.history) }
            }
        }
    }

    private func rows(_ items: [SkejScheduleSummary]) -> some View {
        ForEach(items) { item in
            ScheduledItemRow(item: item)
                .modifier(ScheduledItemActions(item: item, rescheduling: $rescheduling, canceling: $canceling))
        }
    }
}
