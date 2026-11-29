import SwiftUI

struct RescheduleView: View {
    let item: SkejScheduleSummary
    @Environment(SchedulingModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var date: Date

    init(item: SkejScheduleSummary) {
        self.item = item
        _date = State(initialValue: SkejScheduleTime.snapped(item.date ?? .now))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section { ScheduledItemRow(item: item) }
                ScheduleTimePicker(date: $date)
                if let error = model.errorMessage {
                    Section { Text(error).foregroundStyle(.red) }
                }
            }
            .navigationTitle("Reschedule")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(model.isMutating)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.isMutating ? "Saving…" : "Save") {
                        Task { if await model.reschedule(item, to: date) { dismiss() } }
                    }
                    .disabled(model.isMutating)
                }
            }
            .onAppear { model.errorMessage = nil }
        }
    }
}
