import SwiftUI

/// Reschedule and cancel actions shared by Scheduled Posts and the Content Calendar.
struct ScheduledItemActions: ViewModifier {
    @Environment(\.socialTerms) private var terms
    let item: SkejScheduleSummary
    @Binding var rescheduling: SkejScheduleSummary?
    @Binding var canceling: SkejScheduleSummary?

    func body(content: Content) -> some View {
        if item.status.isEditable {
            content
                .swipeActions {
                    Button("Cancel", systemImage: "xmark.circle", role: .destructive) { canceling = item }
                    Button("Reschedule", systemImage: "clock.arrow.circlepath") { rescheduling = item }
                }
                .contextMenu {
                    Button("Reschedule", systemImage: "clock.arrow.circlepath") { rescheduling = item }
                    Button("Cancel Scheduled \(terms.post.rawValue)", systemImage: "xmark.circle", role: .destructive) { canceling = item }
                }
        } else {
            content
        }
    }
}

/// Sheets and the destructive confirmation for `ScheduledItemActions`.
struct ScheduledItemPresentations: ViewModifier {
    @Environment(\.socialTerms) private var terms
    @Environment(SchedulingModel.self) private var model
    @Binding var rescheduling: SkejScheduleSummary?
    @Binding var canceling: SkejScheduleSummary?

    func body(content: Content) -> some View {
        content
            .sheet(item: $rescheduling) { item in RescheduleView(item: item) }
            .confirmationDialog(
                "Cancel Scheduled \(terms.post.rawValue)?",
                isPresented: Binding(get: { canceling != nil }, set: { if !$0 { canceling = nil } }),
                titleVisibility: .visible,
                presenting: canceling
            ) { item in
                Button("Cancel Scheduled \(terms.post.rawValue)", role: .destructive) {
                    Task { _ = await model.cancel(item) }
                }
                Button("Keep Scheduled", role: .cancel) {}
            } message: { _ in
                Text("It won’t be published. This can’t be undone.")
            }
            .sensoryFeedback(.success, trigger: model.completedMutations)
            .alert("Scheduling Failed", isPresented: Binding(
                get: { model.errorMessage != nil && rescheduling == nil },
                set: { if !$0 { model.errorMessage = nil } }
            )) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(model.errorMessage ?? "")
            }
    }
}
