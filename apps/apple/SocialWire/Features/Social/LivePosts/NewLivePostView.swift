import SwiftUI

/// Starts a Bluesky live post: each update publishes as the next post in one thread.
struct NewLivePostView: View {
    @Environment(\.socialTerms) private var terms
    @Environment(LivePostModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var tags = ""
    @State private var destination = LivePostDestination.bluesky
    @State private var publicationURI: String?
    @FocusState private var isFocused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title", text: $title)
                        .focused($isFocused)
                    TextField("Tags", text: $tags)
#if os(iOS)
                        .textInputAutocapitalization(.never)
#endif
                        .autocorrectionDisabled()
                } footer: {
                    Text("Separate tags with spaces or commas. The title and tags are added to every update.")
                }
                Section {
                    Picker("Publish To", selection: $destination) {
                        ForEach(LivePostDestination.allCases) { Text($0.title).tag($0) }
                    }
                    if destination.postsToBlog {
                        Picker("Publication", selection: $publicationURI) {
                            Text("Choose a Publication").tag(String?.none)
                            ForEach(model.publications) { publication in
                                Text(publication.isEditable ? publication.name : "\(publication.name) (pckt Unsupported)")
                                    .tag(Optional(publication.uri))
                                    .selectionDisabled(!publication.isEditable)
                            }
                        }
                    }
                } footer: {
                    if destination.postsToBlog {
                        Text("Each update is appended to one article on your publication with a timestamp heading.")
                    }
                }
                if let error = model.errorMessage {
                    Section { Text(error).foregroundStyle(.red) }
                }
            }
            .navigationTitle("New Live \(terms.post.rawValue)")
            .platformInlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(model.isWorking)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.isWorking ? "Starting…" : "Start") {
                        let parsed = tags.split(whereSeparator: { $0 == "," || $0.isWhitespace }).map(String.init)
                        let publication = model.publications.first { $0.uri == publicationURI }
                        Task {
                            if await model.start(title: title, tags: parsed, destination: destination, publication: publication) { dismiss() }
                        }
                    }
                    .disabled(model.isWorking || title.trimmingCharacters(in: .whitespaces).isEmpty
                              || (destination.postsToBlog && publicationURI == nil))
                }
            }
            .interactiveDismissDisabled(model.isWorking)
            .onAppear {
                model.errorMessage = nil
                isFocused = true
            }
        }
    }
}
