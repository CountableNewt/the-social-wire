import SwiftUI

struct ProfileView: View {
    @Environment(SocialWireAppModel.self) private var appModel
#if os(macOS)
    @Environment(SocialEnvironment.self) private var social: SocialEnvironment?
    @State private var showsSocialProfile = false
#endif
    @Environment(\.dismiss) private var dismiss
    @State private var showPurgeIndexedDataConfirm = false
    @State private var showPublicReadHistoryConfirm = false
    @State private var checkingHistorySupport = true
    var settingsRoute: NewsRoute? = nil

    var body: some View {
        List {
            Section {
                HStack(spacing: 16) {
                    ViewerProfileAvatar(size: 56)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(displayName)
                            .font(.headline)
                        if let handle = appModel.viewerProfile?.handle, !handle.isEmpty {
                            Text(handle)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        if let did = appModel.viewerDID {
                            Text(did)
                                .font(.caption2)
                                .foregroundStyle(.tertiary)
                                .lineLimit(2)
                        }
                    }
                }
                .padding(.vertical, 4)
            }

            if !appModel.myPublications.isEmpty {
                Section("My Publications") {
                    ForEach(appModel.myPublications) { publication in
                        Button {
                            openPublication(publication)
                        } label: {
                            HStack(spacing: 12) {
                                PublicationAvatar(publication: publication, size: 40)
                                Text(publication.title)
                                    .font(.headline)
                                    .foregroundStyle(Color.primary)
                                    .lineLimit(2)
                                Spacer(minLength: 8)
                                Image(systemName: "chevron.right")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.tertiary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            ProfileToolsSection()
#if os(macOS)
            Section {
                if let social {
                    Button("Social Profile", systemImage: "at") { showsSocialProfile = true }
                        .sheet(isPresented: $showsSocialProfile) {
                            CurrentProfileView()
                                .socialEnvironment(social)
                                .frame(minWidth: 540, idealWidth: 700, minHeight: 500, idealHeight: 680)
                        }
                }
                NavigationLink {
                    PrivateArticleDraftsView()
                } label: {
                    Label("Articles", systemImage: "square.and.pencil")
                }
                NavigationLink {
                    AnalyticsView()
                } label: {
                    Label("Analytics", systemImage: "chart.xyaxis.line")
                }
                .accessibilityIdentifier("profile-analytics")
            }
#endif

            Section {
                if let settingsRoute {
                    NavigationLink(value: settingsRoute) {
                        Label("Settings", systemImage: "gearshape")
                    }
                    .accessibilityIdentifier("account-open-settings")
                } else {
                    NavigationLink {
                        SettingsView(showsDoneButton: false)
                    } label: {
                        Label("Settings", systemImage: "gearshape")
                    }
                    .accessibilityIdentifier("account-open-settings")
                }

                NavigationLink {
                    UserInputFeedbackView()
                } label: {
                    Label("Send Feedback", systemImage: "bubble.left.and.bubble.right")
                }
            }

            if PDSReadStateSyncService.isEnabled {
                Section {
                    if checkingHistorySupport {
                        ProgressView("Checking Read History Storage…")
                    } else if appModel.readStateSync.isPDSAuthoritative {
                        Label(appModel.readStateSync.isUsingPersonalSpace ? "Personal Space Read History" : "Public Read History Enabled", systemImage: "checkmark.circle")
                    } else {
                        Button(appModel.readStateSync.isMigrating ? "Publishing Read History…" : "Enable Public Read History") {
                            showPublicReadHistoryConfirm = true
                        }
                        .disabled(appModel.readStateSync.isMigrating || appModel.readStateSync.authority == nil)
                    }
                    if let message = appModel.readStateSync.statusMessage {
                        Text(message).font(.footnote).foregroundStyle(.secondary)
                    }
                    if appModel.readStateSync.pendingCount > 0 && !appModel.readStateSync.requiresReauthentication {
                        Button("Retry Sync") { Task { await appModel.readStateSync.flush() } }
                    }
                } header: {
                    Text(appModel.readStateSync.isUsingPersonalSpace ? "Personal Space Read History" : "Read History")
                } footer: {
                    Text(appModel.readStateSync.isUsingPersonalSpace
                         ? "Read history syncs automatically through your personal ATProto Space. Access is controlled by your PDS."
                         : PDSReadStateSyncService.publicHistoryNotice)
                }
            }

            Section {
                Button("Log Out", role: .destructive) {
                    appModel.signOut()
                    dismiss()
                }
                .accessibilityIdentifier("account-log-out")
            }

            if !appModel.readStateSync.isPDSAuthoritative {
                Section {
                    Button("Purge Indexed Data", role: .destructive) {
                        showPurgeIndexedDataConfirm = true
                    }
                    .disabled(PDSReadStateSyncService.isEnabled && appModel.readStateSync.authority == nil)
                } footer: {
                    Text("Removes your AppView read marks from the Social Wire index.")
                }
            }
        }
        .task(id: appModel.viewerDID) {
            checkingHistorySupport = true
            await appModel.refreshPublicReadHistoryStatus()
            checkingHistorySupport = false
        }
        .alert("Enable Public Read History?", isPresented: $showPublicReadHistoryConfirm) {
            Button("Enable Public Read History") { Task { await appModel.enablePublicReadHistory() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(PDSReadStateSyncService.publicHistoryNotice)
        }
        .confirmationDialog(
            "Purge Indexed Data?",
            isPresented: $showPurgeIndexedDataConfirm,
            titleVisibility: .visible
        ) {
            Button("Purge Indexed Data", role: .destructive) {
                Task { await appModel.purgeIndexedAppViewData() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This deletes AppView read marks for your account on the gateway.")
        }
        .navigationTitle("Profile")
        .platformInlineNavigationTitle()
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Done") {
                    dismiss()
                }
            }
        }
    }

    private var displayName: String {
        if let name = appModel.viewerProfile?.displayName?.trimmingCharacters(in: .whitespacesAndNewlines),
           !name.isEmpty
        {
            return name
        }
        if let handle = appModel.viewerProfile?.handle, !handle.isEmpty {
            return handle
        }
        return appModel.viewerDID ?? "Account"
    }

    private func openPublication(_ publication: DiscoveredPublication) {
        Task {
            await appModel.selectPublication(publication)
            guard appModel.selectedPublication?.publicationId == publication.publicationId else { return }
            dismiss()
        }
    }
}
