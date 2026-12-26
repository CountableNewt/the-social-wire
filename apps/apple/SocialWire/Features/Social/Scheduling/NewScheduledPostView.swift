import SwiftUI

struct NewScheduledPostView: View {
    @Environment(\.socialTerms) private var terms
    @Environment(SchedulingModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var date = SkejScheduleTime.nextSlot()
    @FocusState private var isFocused: Bool

    private var characterCount: Int { text.count }
    private var canSchedule: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && characterCount <= 300 && !model.isMutating
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("What’s Happening?", text: $text, axis: .vertical)
                        .lineLimit(4...12)
                        .focused($isFocused)
                } footer: {
                    Text("\(characterCount)/300")
                        .monospacedDigit()
                        .foregroundStyle(characterCount > 300 ? .red : .secondary)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
                ScheduleTimePicker(date: $date)
                if let error = model.errorMessage {
                    Section { Text(error).foregroundStyle(.red) }
                }
            }
            .navigationTitle("Schedule \(terms.post.rawValue)")
            .platformInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(model.isMutating)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.isMutating ? "Scheduling…" : "Schedule") {
                        Task { if await model.schedule(text: text, at: date) { dismiss() } }
                    }
                    .disabled(!canSchedule)
                }
            }
            .interactiveDismissDisabled(model.isMutating)
            .onAppear {
                model.errorMessage = nil
                isFocused = true
            }
        }
    }
}
