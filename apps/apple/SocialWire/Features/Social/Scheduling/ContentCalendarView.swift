import SwiftUI

/// Scheduled posts and articles by day.
struct ContentCalendarView: View {
    @Environment(\.socialTerms) private var terms
    @Environment(SchedulingModel.self) private var model
    @State private var day = Calendar.current.startOfDay(for: .now)
    @State private var showsNewPost = false
    @State private var rescheduling: SkejScheduleSummary?
    @State private var canceling: SkejScheduleSummary?

    var body: some View {
        Group {
            if model.connection == .disconnected {
                SchedulingConnectionView()
            } else {
                List {
                    Section {
                        DatePicker("Day", selection: $day, displayedComponents: .date)
                            .datePickerStyle(.graphical)
                    }
                    Section {
                        let items = model.items(on: day)
                        if items.isEmpty {
                            Text(model.isLoading ? "Loading…" : "Nothing Scheduled This Day")
                                .foregroundStyle(.secondary)
                        }
                        ForEach(items) { item in
                            ScheduledItemRow(item: item)
                                .modifier(ScheduledItemActions(item: item, rescheduling: $rescheduling, canceling: $canceling))
                        }
                    } header: {
                        Text(day, format: .dateTime.weekday(.wide).month(.wide).day())
                    }
                }
            }
        }
        .navigationTitle("Content Calendar")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Schedule \(terms.post.rawValue)", systemImage: "plus") { showsNewPost = true }
                    .disabled(model.connection != .connected)
            }
        }
        .sheet(isPresented: $showsNewPost) { NewScheduledPostView() }
        .modifier(ScheduledItemPresentations(rescheduling: $rescheduling, canceling: $canceling))
        .sensoryFeedback(.selection, trigger: day)
        .task { await model.refresh() }
        .refreshable { await model.refresh() }
    }
}
