import SwiftUI

struct ModerationSettingsView: View {
    @Environment(AppServices.self) private var services
    @Environment(\.dismiss) private var dismiss
    @State private var labelerDIDs: [String] = []
    @State private var search = ""
    @State private var typeahead = ActorTypeaheadModel()
    @State private var pendingRemoval: String?
    @State private var activeLabelerDIDs: [String] = []
    @State private var labelerProfiles: [String: ActorTypeaheadResult] = [:]
    @State private var loadError: String?
    @State private var isLoadingLabelers = true
    @State private var contentPreferences = SocialContentPreferencesModel()
    @State private var isSaving = false
    @State private var saveError: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Label("Bluesky Moderation Is Required", systemImage: "checkmark.shield")
                } footer: {
                    Text("Labeler subscriptions and label preferences are shared with Bluesky.")
                }

                Section {
                    ForEach([ModeratedAccountList.muted, .blocked], id: \.self) { list in
                        NavigationLink {
                            ModeratedAccountsView(list: list)
                        } label: {
                            Label {
                                Text(list.title)
                            } icon: {
                                Image(systemName: list.systemImage)
                            }
                        }
                    }
                } header: {
                    Text("Accounts")
                } footer: {
                    Text("Mutes are private. Blocks are public. Both apply across Bluesky.")
                }

                Section {
                    if contentPreferences.isLoading {
                        ProgressView("Loading Content Preferences…")
                    } else if let error = contentPreferences.errorMessage {
                        Text(error).foregroundStyle(.secondary)
                        Button("Retry Content Preferences") {
                            Task { await contentPreferences.load(services: services) }
                        }
                    } else {
                        Toggle("Adult Content", isOn: $contentPreferences.adultContentEnabled)
                        ForEach(SocialContentPreferencesModel.labels, id: \.id) { label in
                            Picker(label.name, selection: Binding(
                                get: { contentPreferences.visibility[label.id] ?? "warn" },
                                set: { contentPreferences.visibility[label.id] = $0 }
                            )) {
                                Text("Show").tag("ignore")
                                Text("Warn").tag("warn")
                                Text("Hide").tag("hide")
                            }
                            .disabled(label.id != "nudity" && !contentPreferences.adultContentEnabled)
                        }
                    }
                } header: {
                    Text("Content Warnings")
                } footer: {
                    Text("These preferences are shared with Bluesky. Labeler-specific choices take precedence. Adult content remains hidden while disabled.")
                }

                Section("Active Labelers") {
                    if isLoadingLabelers {
                        ProgressView()
                    } else if let loadError {
                        Text(loadError)
                            .foregroundStyle(.secondary)
                        Button("Retry Active Labelers") {
                            Task {
                                isLoadingLabelers = true
                                self.loadError = nil
                                await loadActiveLabelers()
                            }
                        }
                    } else if activeLabelerDIDs.isEmpty {
                        Text("No active labelers")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(activeLabelerDIDs, id: \.self) { did in
                            labelerRow(did: did)
                        }
                    }
                }

                Section("Add Labeler") {
                    TextField("Search Accounts", text: $search)
#if os(iOS)
                        .textInputAutocapitalization(.never)
#endif
                        .autocorrectionDisabled()
                    ForEach(typeahead.results.filter {
                        !labelerDIDs.contains($0.did) && !activeLabelerDIDs.contains($0.did)
                    }) { actor in
                        Button {
                            labelerDIDs.append(actor.did)
                            search = ""
                            typeahead.clear()
                        } label: {
                            Label(actor.displayName ?? actor.handle, systemImage: "plus.circle")
                        }
                    }
                }

                Section("Additional Labelers") {
                    if labelerDIDs.isEmpty {
                        Text("No additional labelers")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(labelerDIDs, id: \.self) { did in
                        HStack {
                            Text(did).lineLimit(1)
                            Spacer()
                            Button("Remove", systemImage: "trash", role: .destructive) {
                                pendingRemoval = did
                            }
                            .labelStyle(.iconOnly)
                        }
                    }
                }
            }
            .onChange(of: search) { _, value in typeahead.search(value) }
            .task {
                await contentPreferences.load(services: services)
                await loadActiveLabelers()
            }
#if os(macOS)
            .frame(minWidth: 480, minHeight: 440)
#endif
            .roundedNavigationTitle("Moderation")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        save()
                    }
                    .disabled(isSaving || isLoadingLabelers || loadError != nil || contentPreferences.isLoading || contentPreferences.errorMessage != nil)
                }
            }
            .alert("Couldn’t Save Moderation Settings", isPresented: Binding(
                get: { saveError != nil }, set: { if !$0 { saveError = nil } }
            )) {
                Button("OK", role: .cancel) {}
            } message: { Text(saveError ?? "Please Try Again.") }
            .confirmationDialog(
                "Remove Labeler?",
                isPresented: removalBinding,
                titleVisibility: .visible
            ) {
                Button("Remove", role: .destructive) {
                    if let pendingRemoval {
                        labelerDIDs.removeAll { $0 == pendingRemoval }
                    }
                    pendingRemoval = nil
                }
            }
        }
    }

    private var removalBinding: Binding<Bool> {
        Binding(
            get: { pendingRemoval != nil },
            set: { if !$0 { pendingRemoval = nil } }
        )
    }

    @ViewBuilder
    private func labelerRow(did: String) -> some View {
        NavigationLink {
            LabelerModerationView(did: did)
        } label: {
            HStack(spacing: 10) {
                if let profile = labelerProfiles[did] {
                    AsyncImage(url: profile.avatar) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Image(systemName: "person.crop.circle.fill")
                            .foregroundStyle(.secondary)
                    }
                    .frame(width: 36, height: 36)
                    .clipShape(.rect(cornerRadius: 8))

                    VStack(alignment: .leading, spacing: 1) {
                        Text(profile.displayName ?? profile.handle)
                            .lineLimit(1)
                        Text("@\(profile.handle)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                } else {
                    Image(systemName: "person.crop.circle")
                        .foregroundStyle(.secondary)
                    Text(did)
                        .font(.subheadline)
                        .lineLimit(1)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func loadActiveLabelers() async {
        defer { isLoadingLabelers = false }
        do {
            activeLabelerDIDs = try await services.activeLabelerDIDs()
            labelerDIDs = activeLabelerDIDs.filter { $0 != AppServices.requiredLabelerDID }
            for did in activeLabelerDIDs {
                guard let data = try? await services.appViewRequest(
                    "app.bsky.actor.getProfile",
                    ["actor": did]
                ), let profile = try? JSONDecoder().decode(ActorTypeaheadResult.self, from: data) else {
                    continue
                }
                labelerProfiles[did] = profile
            }
        } catch {
            loadError = "The Social Wire couldn’t load your active labelers."
        }
    }

    private func save() {
        isSaving = true
        Task {
            defer { isSaving = false }
            do {
                try await contentPreferences.save(services: services)
                try await services.updateLabelerConfiguration(true, labelerDIDs)
                await services.moderation.refresh(services: services)
                dismiss()
            } catch {
                saveError = "The Social Wire Couldn’t Save Your Moderation Settings."
            }
        }
    }
}
