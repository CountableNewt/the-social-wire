import SwiftUI

struct SocialReportView: View {
    let subject: SocialReportSubject

    @Environment(AppServices.self) private var services
    @Environment(\.dismiss) private var dismiss
    @State private var model = SocialModerationMenuModel()
    @State private var reason = SocialReportReason.spam
    @State private var details = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Reason", selection: $reason) {
                        ForEach(SocialReportReason.allCases) { Text($0.title).tag($0) }
                    }
                }

                Section {
                    TextField("Additional Details", text: $details, axis: .vertical)
                        .lineLimit(4...10)
                } footer: {
                    Text("This report goes to Bluesky Moderation. Include details that help reviewers understand what happened.")
                }

                if let failure = model.failure {
                    Section {
                        Text(failure.message).foregroundStyle(.red)
                        if failure.requiresAuthorization { SocialReauthorizeButton() }
                    }
                }
            }
            .disabled(model.isPerforming)
            .navigationTitle(Text(subject.title))
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send Report") { send() }
                        .disabled(model.isPerforming || details.count > SocialModerationClient.maximumDetailsLength)
                }
            }
        }
        .interactiveDismissDisabled(model.isPerforming)
        .presentationDetents([.medium, .large])
    }

    private func send() {
        model.failure = nil
        Task {
            if await model.perform(.report(subject, reason: reason, details: details), services: services) {
                dismiss()
            }
        }
    }
}
