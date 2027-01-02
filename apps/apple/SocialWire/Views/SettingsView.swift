import SwiftUI

struct SettingsView: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.dismiss) private var dismiss
    @Environment(SocialEnvironment.self) private var social: SocialEnvironment?

    /// When pushed from **Profile**, use the navigation back button instead of **Done**.
    var showsDoneButton: Bool = true
    @AppStorage(AppAccentColor.storageKey) private var accentRaw = AppAccentColor.indigo.rawValue
    @AppStorage("the-social-wire.theme.v1") private var themeRaw = AppThemePreference.system.rawValue
    @AppStorage("the-social-wire.font.v1") private var fontRaw = AppFontPreference.rounded.rawValue
    @AppStorage("the-social-wire.bold-text.v1") private var boldText = false
    @State private var isSavingArticlePreferences = false
    @State private var pendingReadLaterProvider = "latr-link"
    @State private var showsSocialSettings = false

    var body: some View {
        Form {
            if let viewerDID = appModel.viewerDID {
                ScheduledContentPrivacySection(model: appModel.scheduledContentPrivacy, owner: viewerDID)
                NewsStartupSettingsSection(viewerDID: viewerDID)
                    .id(viewerDID)
            }

            if appModel.personalSpaceCleanupPending {
                Section("Personal Space") {
                    Text("Your private data is available. An old public copy remains until cleanup permission is allowed. Sign out and sign in again to finish cleanup.")
                        .foregroundStyle(.secondary)
                }
            }

            Section("App Navigation") {
                NavigationLink {
                    NativeTabSettingsView()
                } label: {
                    Label("Customize Tabs", systemImage: "slider.horizontal.3")
                }
            }

            Section("Appearance") {
                Picker("Theme", selection: $themeRaw) {
                    ForEach(AppThemePreference.allCases) { theme in
                        Text(theme.title).tag(theme.rawValue)
                    }
                }
                Picker("Theme Color", selection: $accentRaw) {
                    ForEach(AppAccentColor.allCases) { accent in
                        Label {
                            Text(accent.title)
                        } icon: {
                            Circle()
                                .fill(accent.color)
                                .frame(width: 16, height: 16)
                        }
                        .tag(accent.rawValue)
                    }
                }
                .accessibilityIdentifier("settings-theme-color")
                Picker("Typography", selection: $fontRaw) {
                    ForEach(AppFontPreference.allCases) { font in
                        Text(font.title).tag(font.rawValue)
                    }
                }
                Toggle("Bold Text", isOn: $boldText)
            }
            .onChange(of: [themeRaw, fontRaw, accentRaw, String(boldText)]) { _, _ in
                Task { await appModel.synchronizeAppleAppearance() }
            }

            if let social = social ?? appModel.currentSocialEnvironment() {
                Section {
                    Toggle("Saved Feed Posts", isOn: Binding(
                        get: { social.savedFeedPosts },
                        set: { social.savedFeedPosts = $0 }
                    ))
                } header: {
                    Text("Following")
                } footer: {
                    Text("Mix posts from your saved feeds into Following.")
                }
                SocialTerminologySection(social: social)
            }

            Section("Articles") {
                Picker(
                    "Open RSS Articles In",
                    selection: Binding(
                        get: { appModel.feedPreferences.articleOpenMode },
                        set: { mode in
                            Task { await appModel.setArticleOpenMode(mode) }
                        }
                    )
                ) {
                    ForEach(ArticleOpenMode.allCases) { mode in
                        Text(mode.title).tag(mode)
                    }
                }

                Text("Original Website opens RSS stories on the publisher's webpage. Native Reader keeps RSS stories inside the app. Other stories always open on their publisher's website.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }

            Section("Article Content Warnings") {
                ForEach(["sexual", "ai-generated"], id: \.self) { label in
                    Picker(label == "sexual" ? "Sexual Content" : "Made With AI", selection: Binding(
                        get: { ArticleLabelVisibility.preference(for: label, preferences: appModel.preferencesFromGateway?.articleLabelPreferences) },
                        set: { value in
                            isSavingArticlePreferences = true
                            Task {
                                await appModel.setArticleLabelVisibility(value, for: label)
                                isSavingArticlePreferences = false
                            }
                        }
                    )) {
                        ForEach(ArticleLabelVisibility.allCases, id: \.self) { value in
                            Text(value.title).tag(value)
                        }
                    }
                    .disabled(appModel.viewerDID == nil || isSavingArticlePreferences)
                }
                Text("Applies to publisher-labeled articles and saved links. Unknown labels do not affect visibility.")
                    .font(.footnote).foregroundStyle(.secondary)
            }

            Section("Saved") {
                Picker(
                    "Provider",
                    selection: Binding(
                        get: { pendingReadLaterProvider },
                        set: { provider in
                            pendingReadLaterProvider = provider
                            if provider == "semble" {
                                Task { await appModel.loadOwnedSembleCollections() }
                            } else {
                                Task { await appModel.configureReadLater(serviceID: provider) }
                            }
                        }
                    )
                ) {
                    Text("L@tr Link").tag("latr-link")
                    Text("Semble").tag("semble")
                }

                if pendingReadLaterProvider == "semble" {
                    if appModel.isLoadingSemble && appModel.sembleCollections.isEmpty {
                        HStack {
                            ProgressView()
                            Text("Loading Your Collections")
                        }
                    } else {
                        Picker(
                            "Collection",
                            selection: Binding<String?>(
                                get: { appModel.configuredSembleCollectionURI },
                                set: { uri in
                                    guard let uri,
                                          let collection = appModel.sembleCollections.first(where: { $0.uri == uri })
                                    else { return }
                                    Task {
                                        await appModel.configureReadLater(
                                            serviceID: "semble",
                                            sembleCollection: collection
                                        )
                                    }
                                }
                            )
                        ) {
                            Text("Choose a Collection").tag(String?.none)
                            ForEach(appModel.sembleCollections) { collection in
                                Text(collection.name).tag(Optional(collection.uri))
                            }
                        }
                    }

                    Text("Only collections owned by your signed-in account can be used for Saved. Choose a collection before Semble saves are enabled.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)

                    Button("Reload Collections", systemImage: "arrow.clockwise") {
                        Task { await appModel.loadOwnedSembleCollections() }
                    }
                }
            }

            Section {
                ForEach(appModel.visiblePrimaryTabFeedChoices) { feed in
                    Toggle(
                        isOn: Binding(
                            get: { appModel.primaryTabFeeds.contains(feed) },
                            set: { appModel.setPrimaryTabFeedEnabled($0, feed: feed) }
                        )
                    ) {
                        Label(feed.title, systemImage: feed.systemImage)
                    }
                }
            } header: {
                Text("News Feeds")
            } footer: {
                Text("Choose which feeds appear within News. Use Customize Tabs to organize the app navigation and Open On Launch to choose your starting destination.")
            }

            Section("Feed Display") {
                if let error = appModel.discoveryFeedSaveError {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(.red)
                }

                ForEach(ReaderListSource.preferenceCases) { source in
                    FeedDisplayPicker(
                        title: source.rawValue,
                        supportsCount: true,
                        canHide: true,
                        selection: Binding(
                            get: {
                                .current(
                                    isVisible: appModel.visibleReaderListSources.contains(source),
                                    showsCount: appModel.showsTopLevelFeedUnreadCount(for: source)
                                )
                            },
                            set: { option in
                                Task {
                                    await appModel.setFeedDisplayOption(option, for: source)
                                }
                            }
                        )
                    )
                }
            }

            Section {
                let activeSocial = social ?? appModel.currentSocialEnvironment()
                if DelegatedAccountsModel.isEnabled, let activeSocial {
                    NavigationLink {
                        DelegatedAccountsView()
                            .socialEnvironment(activeSocial)
                    } label: {
                        Label("Delegated Accounts", systemImage: "person.2")
                    }
                    .accessibilityIdentifier("settings-delegated-accounts")

                    Toggle(
                        isOn: Binding(
                            get: { activeSocial.showsHomeAccountSwitcher },
                            set: { activeSocial.showsHomeAccountSwitcher = $0 }
                        )
                    ) {
                        Label("Home Account Switcher", systemImage: "arrow.left.arrow.right")
                    }
                    .accessibilityIdentifier("settings-home-account-switcher")
                }
                if activeSocial != nil { MacAppViewPicker() }
                if activeSocial != nil {
                    Button("Social Settings", systemImage: "hand.raised") { showsSocialSettings = true }
                }
                NavigationLink {
                    ProfileView()
                } label: {
                    Label("Account Details", systemImage: "person.crop.circle")
                }
                LabeledContent("DID", value: appModel.viewerDID ?? "")
            } header: {
                Text("Account")
            } footer: {
                if DelegatedAccountsModel.isEnabled, (social ?? appModel.currentSocialEnvironment()) != nil {
                    Text("Show a quick account switcher on the Social Home tab when delegated accounts are linked.")
                }
            }

            Section("Help") {
                NavigationLink {
                    UserInputFeedbackView()
                } label: {
                    Label("Send Feedback", systemImage: "bubble.left.and.bubble.right")
                }
                if let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String {
                    LabeledContent("Version", value: version)
                }
            }
        }
        .navigationTitle("Settings")
        .sheet(isPresented: $showsSocialSettings) {
            if let activeSocial = social ?? appModel.currentSocialEnvironment() {
                ProfileSettingsView().socialEnvironment(activeSocial)
            }
        }
        .task {
            appModel.loadPrimaryTabPreferences()
            pendingReadLaterProvider = appModel.isSembleReadLaterEnabled ? "semble" : "latr-link"
            if pendingReadLaterProvider == "semble" {
                await appModel.loadOwnedSembleCollections()
            }
        }
        .toolbar {
            if showsDoneButton {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        dismiss()
                    }
                }
            }
        }
    }

}
