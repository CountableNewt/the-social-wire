import Feeds
import SwiftUI

struct SocialProfileView: View {
    @Environment(\.socialTerms) private var terms
    var actor: String?
    var isAccountRoot = false

    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(AppServices.self) private var services
    @State private var model = ProfileModel()
    @State private var selectedSection = ProfileSection.posts
#if os(iOS)
    @State private var showsSettings = false
#endif
    @State private var showsEditor = false
    @State private var showsStickyIdentity = false
    @State private var moderation = SocialModerationMenuModel()

    var body: some View {
        Group {
            if let profile = model.profile {
                GeometryReader { geometry in
                    ScrollView {
                        LazyVStack(spacing: 0) {
                                ProfileHeaderView(
                                    profile: profile,
                                    links: model.links,
                                    pinnedLinks: model.pinnedLinks,
                                    germAvailability: model.availableGermDM,
                                    topSafeAreaInset: geometry.safeAreaInsets.top,
                                    isCurrentProfile: model.isCurrentProfile,
                                    isFollowing: model.isFollowing,
                                    isUpdatingFollow: model.isUpdatingFollow,
                                    followErrorGeneration: model.followErrorGeneration,
                                    onFollow: {
                                        Task { await model.toggleFollow(services: services) }
                                    }
                                )

                                if !model.isCurrentProfile { SocialAccountStatusBanner(did: profile.did) }

                                if model.isCurrentProfile {
                                    Button("Edit Profile", systemImage: "pencil") { showsEditor = true }
                                        .buttonStyle(.bordered)
                                        .padding(.vertical, 8)
                                        .accessibilityIdentifier("profile-edit")
                                }

                                AccountLabelsView(author: profile.timelineAuthor)
                                    .frame(maxWidth: .infinity)
                                    .padding(.horizontal)
                                    .padding(.bottom, 2)

                                Section {
                                    selectedContent
                                        .padding(.top, 10)
                                } header: {
                                    sectionPicker
                                }
                        }
                    }
                    .onScrollGeometryChange(for: Bool.self) { scrollGeometry in
                        scrollGeometry.visibleRect.minY > 150
                    } action: { _, isPastIdentity in
                        showsStickyIdentity = isPastIdentity
                    }
                    .refreshable { await refreshSelectedContent() }
                }
            } else if model.didFail {
                ContentUnavailableView(
                    "Profile Unavailable",
                    systemImage: "person.crop.circle.badge.exclamationmark"
                )
            } else {
                ProgressView("Loading Profile")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(isAccountRoot ? "Profile" : "")
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
#endif
        .toolbar {
            if let profile = model.profile {
                // Keep title geometry stable while scrolling. Inserting/removing the
                // title can resize the bar and feed back into scroll geometry.
#if os(macOS)
                ToolbarItem(placement: .principal) {
                    ProfileStickyIdentityView(profile: profile, isVisible: showsStickyIdentity)
                }
#else
                ToolbarItem(placement: .title) {
                    ProfileStickyIdentityView(profile: profile, isVisible: showsStickyIdentity)
                }
#endif
            }
            if let profile = model.profile, !model.isCurrentProfile {
                ToolbarItem(placement: .primaryAction) {
                    Menu("More", systemImage: "ellipsis") {
                        SocialAccountModerationItems(did: profile.did, handle: profile.handle, model: moderation)
                    }
                    .accessibilityIdentifier("profile-more")
                }
            }
            if isAccountRoot || model.isCurrentProfile {
#if os(iOS)
                ToolbarItem(placement: .primaryAction) {
                    ProfilePublishingMenu()
                }
#endif
                ToolbarItem(placement: .primaryAction) {
                    NavigationLink {
                        AnalyticsView()
                    } label: {
                        Label("Analytics", systemImage: "chart.xyaxis.line")
                    }
                    .accessibilityIdentifier("profile-analytics")
                }
                ToolbarItem(placement: .primaryAction) {
#if os(macOS)
                    SettingsLink { Label("Settings", systemImage: "gearshape") }
                        .accessibilityIdentifier("profile-settings")
#else
                    Button("Settings", systemImage: "gearshape") {
                        showsSettings = true
                    }
                    .sensoryFeedback(.selection, trigger: showsSettings)
                    .accessibilityIdentifier("profile-settings")
#endif
                }
            }
        }
#if os(iOS)
        .sheet(isPresented: $showsSettings) {
            NavigationStack {
                SettingsView()
            }
        }
#endif
        .sheet(isPresented: $showsEditor) {
            if let did = model.profile?.did {
                EditProfileView(did: did) { record in
                    if let pdsURL = appModel.authService.session?.pdsURL {
                        model.applySavedProfile(record, pdsURL: pdsURL)
                    }
                }
            }
        }
        .socialModerationDialogs(moderation)
        .environment(\.openedProfileDID, model.profile?.did)
        .videoPlaybackViewport()
        .task {
            await model.load(actor: actor, services: services)
        }
        .task { await services.moderation.load(services: services) }
        .sensoryFeedback(.selection, trigger: selectedSection)
        .task(id: "\(model.profile?.did ?? ""):\(selectedSection.rawValue)") {
            guard let did = model.profile?.did else { return }
            let section = selectedSection
            if let timeline = model.timeline(for: section) {
                await timeline.load()
            } else if [.reviews, .reading, .semble].contains(section), model.externalStates[section] == nil {
                await model.loadExternalSection(section, did: did)
            }
        }
    }

    private var sectionPicker: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(model.availableSections) { section in
                    Button(section == .posts ? terms.posts : section.rawValue) {
                        selectedSection = section
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(selectedSection == section ? .accentColor : .secondary)
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 10)
        }
        .scrollIndicators(.hidden)
        .scrollClipDisabled(false)
    }

    @ViewBuilder
    private var selectedContent: some View {
        switch selectedSection {
        case .posts, .replies, .media, .likes:
            timelineContent
        case .reviews:
            externalContent(model.reviews, section: .reviews, symbol: "star.bubble")
        case .reading:
            externalContent(model.reading, section: .reading, symbol: "books.vertical")
        case .semble:
            externalContent(model.sembleCollections, section: .semble, symbol: "rectangle.stack")
        case .publications:
            publicationContent
        case .lists:
            resourceContent(model.lists, emptyTitle: "No Lists", symbol: "list.bullet")
        case .starterPacks:
            resourceContent(model.starterPacks, emptyTitle: "No Starter Packs", symbol: "person.3")
        }
    }

    @ViewBuilder
    private var timelineContent: some View {
        if let did = model.profile?.did, services.relationships.relationship(with: did).isBlocked {
            ContentUnavailableView("Posts Hidden", systemImage: "nosign")
                .padding(.vertical, 40)
        } else if services.moderation.snapshot == nil, let error = services.moderation.errorMessage {
            ContentUnavailableView {
                Label("Moderation Settings Unavailable", systemImage: "exclamationmark.shield")
            } description: {
                Text(error)
            } actions: {
                Button("Retry Moderation Settings") {
                    Task { await services.moderation.refresh(services: services) }
                }
                .buttonStyle(.borderedProminent)
            }
            .padding(.vertical, 40)
        } else if services.moderation.snapshot == nil {
            ProgressView("Loading \(terms.posts)")
                .frame(maxWidth: .infinity)
                .padding(.vertical, 40)
        } else if let timeline = model.timeline(for: selectedSection) {
            if timeline.posts.isEmpty, timeline.isLoading {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding()
            } else if timeline.posts.isEmpty {
                ContentUnavailableView("No \(selectedSection == .posts ? terms.posts : selectedSection.rawValue)", systemImage: "text.bubble")
                    .padding(.vertical, 40)
            } else {
                ForEach(timeline.posts) { post in
                    TimelinePostRow(post: post)
                        .padding(.horizontal)
                    Divider().padding(.leading, 68)
                }
                Color.clear
                    .frame(height: 1)
                    .task(id: "\(timeline.posts.last?.id ?? ""):\(timeline.paginationRevision)") {
                        guard timeline.canLoadMore, let lastPost = timeline.posts.last else { return }
                        await timeline.loadMore(after: lastPost)
                    }
            }
        }
    }

    @ViewBuilder
    private var publicationContent: some View {
        if model.publications.isEmpty {
            ContentUnavailableView("No Publications", systemImage: "newspaper")
                .padding(.vertical, 40)
        } else {
            LazyVStack(spacing: 12) {
                ForEach(model.publications) { publication in
                    ProfilePublicationCard(publication: publication)
                }
            }
            .padding(.horizontal)
            .padding(.bottom)
        }
    }

    @ViewBuilder
    private func externalContent(_ items: [ProfileModel.ExternalItem], section: ProfileSection, symbol: String) -> some View {
        switch model.externalState(for: section) {
        case .loading:
            ProgressView("Loading \(section.rawValue)")
                .frame(maxWidth: .infinity).padding(.vertical, 40)
        case .empty:
            ContentUnavailableView("No \(section.rawValue)", systemImage: symbol)
                .padding(.vertical, 40)
        case .failed:
            ContentUnavailableView {
                Label("\(section.rawValue) Unavailable", systemImage: "wifi.exclamationmark")
            } description: {
                Text("The Social Wire couldn’t load this collection.")
            } actions: {
                Button("Try Again") { Task { await model.retryExternalSection(section) } }
                    .buttonStyle(.borderedProminent)
            }
            .padding(.vertical, 40)
        case .populated:
            externalItems(items, symbol: symbol)
        }
    }

    private func externalItems(_ items: [ProfileModel.ExternalItem], symbol: String) -> some View {
        LazyVStack(spacing: 12) {
            ForEach(items) { item in
                HStack(alignment: .top, spacing: 12) {
                    if let imageURL = item.imageURL {
                        AsyncImage(url: imageURL) { image in
                            image.resizable().scaledToFill()
                        } placeholder: {
                            Image(systemName: symbol)
                                .foregroundStyle(.secondary)
                        }
                        .frame(width: 64, height: 88)
                        .clipShape(.rect(cornerRadius: 10))
                    } else {
                        Image(systemName: symbol)
                            .font(.title2)
                            .foregroundStyle(.tint)
                            .frame(width: 44, height: 44)
                            .background(.fill.tertiary, in: .rect(cornerRadius: 10))
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.title)
                            .font(.headline)
                        if let subtitle = item.subtitle {
                            Text(subtitle)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        if let detail = item.detail, !detail.isEmpty {
                            Text(detail)
                                .font(.subheadline)
                                .lineLimit(4)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
                .background(.fill.tertiary, in: .rect(cornerRadius: 16))
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private func resourceContent(
        _ resources: [ProfileModel.NamedResource],
        emptyTitle: LocalizedStringKey,
        symbol: String
    ) -> some View {
        if resources.isEmpty {
            ContentUnavailableView(emptyTitle, systemImage: symbol)
                .padding(.vertical, 40)
        } else {
            LazyVStack(spacing: 0) {
                ForEach(resources) { resource in
                    HStack(spacing: 12) {
                        AsyncImage(url: resource.avatarURL) { image in
                            image.resizable().scaledToFill()
                        } placeholder: {
                            Image(systemName: symbol).foregroundStyle(.secondary)
                        }
                        .frame(width: 44, height: 44)
                        .background(.fill.tertiary, in: .rect(cornerRadius: 10))
                        .clipShape(.rect(cornerRadius: 10))

                        VStack(alignment: .leading, spacing: 2) {
                            Text(resource.name).font(.headline)
                            if let description = resource.description {
                                Text(description)
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(2)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding()
                    Divider().padding(.leading, 72)
                }
            }
        }
    }


    private func refreshSelectedContent() async {
        if [.reviews, .reading, .semble].contains(selectedSection) {
            await model.retryExternalSection(selectedSection)
        } else {
            await model.timeline(for: selectedSection)?.refreshVisibleContent()
        }
    }
}
