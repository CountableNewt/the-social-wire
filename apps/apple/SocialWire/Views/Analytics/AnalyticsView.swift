import Charts
import SwiftUI

struct AnalyticsView: View {
    @Environment(SocialWireAppModel.self) private var appModel
    @State private var model = AnalyticsModel()
    @State private var days = 30
    @State private var refreshRevision = 0

    var body: some View {
        let terms = appModel.currentSocialEnvironment()?.terminology ?? SocialTerminology()
        List {
            Section {
                Picker("Period", selection: $days) {
                    Text("7 Days").tag(7)
                    Text("30 Days").tag(30)
                    Text("90 Days").tag(90)
                }
                .pickerStyle(.segmented)
            }
            if model.isLoading {
                ProgressView("Loading Analytics")
            }
            if !model.errors.isEmpty {
                Section("Couldn’t Load All Analytics") {
                    ForEach(model.errors, id: \.self) { Text($0).foregroundStyle(.secondary) }
                    Button("Try Again") { refreshRevision += 1 }
                }
            }
            if let summary = model.summary {
                AnalyticsTrendView(points: summary.series)
                Section("Social Wire Traffic") {
                    metric("Impressions", summary.totals.tracking.impressions)
                    metric("Views", summary.totals.tracking.views)
                    metric("Outbound Clicks", summary.totals.tracking.outboundClicks)
                    if !summary.coverage.inventoryComplete {
                        Text("Some content is still being indexed. Totals may be incomplete.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            if let bluesky = model.bluesky {
                Section("Bluesky") {
                    metric(terms.followers, bluesky.profile.followers)
                    metric("Following", bluesky.profile.following)
                    metric("Total \(terms.posts)", bluesky.profile.posts)
                    if let activity = bluesky.activity {
                        Chart {
                            BarMark(x: .value("Type", terms.posts), y: .value("Count", activity.posts))
                            BarMark(x: .value("Type", "Replies"), y: .value("Count", activity.replies))
                        }
                        .frame(height: 160)
                        LabeledContent("\(terms.posts) Per Day", value: activity.postsPerDay.formatted(.number.precision(.fractionLength(1))))
                    }
                    if !bluesky.coverage.feedAvailable {
                        Text("Bluesky activity is currently unavailable.")
                    } else if !bluesky.coverage.feedComplete {
                        Text("Activity covers only the available portion of your feed.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                Section("Top \(terms.posts)") {
                    if bluesky.topPosts.isEmpty {
                        Text("No \(terms.posts) in This Period").foregroundStyle(.secondary)
                    }
                    ForEach(bluesky.topPosts) { post in
                        VStack(alignment: .leading, spacing: 6) {
                            if let url = Self.safeURL(post.url) {
                                Link(post.title.isEmpty ? "View \(terms.post.rawValue)" : post.title, destination: url)
                            } else {
                                Text(post.title)
                            }
                            Text("Likes: \(count(post.engagement?.likes)) · Replies: \(count(post.engagement?.replies)) · Reposts: \(count(post.engagement?.reposts))")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            if let summary = model.publications {
                Section("Publications · All Time") {
                    if summary.publications.isEmpty {
                        Text("No Publications Yet").foregroundStyle(.secondary)
                    }
                    ForEach(summary.publications) { publication in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(publication.name).font(.headline)
                            metric("Articles", publication.documents)
                            metric("Subscribers", publication.subscribers)
                            metric("Recommendations", publication.recommendations)
                            if !publication.recommendationCoverageComplete {
                                Text("Recommendation coverage is incomplete.").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    if !summary.inventoryComplete {
                        Text("Publication inventory is incomplete.").font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle("Analytics")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Refresh", systemImage: "arrow.clockwise") { refreshRevision += 1 }
                    .disabled(model.isLoading)
            }
        }
        .task(id: "\(appModel.authService.loginIdentity):\(days):\(refreshRevision)") {
            await model.load(gateway: appModel.gateway, auth: appModel.authService, days: days, refresh: refreshRevision > 0)
        }
    }

    private func metric(_ title: String, _ value: Int?) -> some View {
        LabeledContent(title, value: count(value))
    }

    private func count(_ value: Int?) -> String { value.map { $0.formatted() } ?? "—" }

    static func safeURL(_ value: String) -> URL? {
        guard let url = URL(string: value), url.scheme == "https", url.host != nil,
              url.user == nil, url.password == nil else { return nil }
        return url
    }
}
