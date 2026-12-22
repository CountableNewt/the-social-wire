import PhotosUI
import SwiftUI

struct EditProfileView: View {
    let target: ProfileEditorModel.Target?
    let did: String
    let subtitle: String?
    let onSaved: ([String: JSONValue]) -> Void
    @Environment(SocialWireAppModel.self) private var appModel: SocialWireAppModel?
    @Environment(\.dismiss) private var dismiss
    @State private var model = ProfileEditorModel()
    @State private var avatar: PhotosPickerItem?
    @State private var banner: PhotosPickerItem?
    @State private var images: [String: Data] = [:]
    @State private var removedImages: Set<String> = []
    @State private var loadingImages: [String: UUID] = [:]

    init(did: String, onSaved: @escaping ([String: JSONValue]) -> Void) {
        self.target = nil
        self.did = did
        self.subtitle = nil
        self.onSaved = onSaved
    }

    init(target: ProfileEditorModel.Target, subtitle: String? = nil, onSaved: @escaping ([String: JSONValue]) -> Void) {
        self.target = target
        self.did = target.did
        self.subtitle = subtitle
        self.onSaved = onSaved
    }

    private var resolvedTarget: ProfileEditorModel.Target? {
        target ?? appModel.map { .personal(appModel: $0, did: did) }
    }

    var body: some View {
        let avatarLabel = images["avatar"] == nil ? "Choose Profile Photo" : "Profile Photo Selected"
        let bannerLabel = images["banner"] == nil ? "Choose Banner" : "Banner Selected"
        NavigationStack {
            Form {
                if model.isLoading { ProgressView("Loading Profile") }
                if let error = model.errorMessage {
                    Text(error).foregroundStyle(.red)
                    if !model.isLoaded {
                        Button("Try Again") { Task { await loadProfile() } }
                    }
                }
                Section {
                    TextField("Display Name", text: $model.displayName)
                    TextField("Bio", text: $model.bio, axis: .vertical).lineLimit(3...8)
                    TextField("Pronouns", text: $model.pronouns)
                    TextField("Website", text: $model.website)
#if os(iOS)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
#endif
                } header: {
                    Text("Profile")
                } footer: {
                    if let subtitle {
                        Text("Editing \(subtitle)")
                    }
                }
                .disabled(!model.isLoaded || model.isSaving)
                Section("Images") {
                    PhotosPicker(selection: $avatar, matching: .images, preferredItemEncoding: .compatible) {
                        Label(avatarLabel, systemImage: "person.crop.circle")
                    }
                    Button("Remove Profile Photo", role: .destructive) {
                        avatar = nil; images["avatar"] = nil; removedImages.insert("avatar")
                    }
                    PhotosPicker(selection: $banner, matching: .images, preferredItemEncoding: .compatible) {
                        Label(bannerLabel, systemImage: "photo")
                    }
                    Button("Remove Banner", role: .destructive) {
                        banner = nil; images["banner"] = nil; removedImages.insert("banner")
                    }
                    if !loadingImages.isEmpty { ProgressView("Loading Image") }
                    Text("JPEG or PNG, up to 1 MB each. Changes are applied when you save.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .disabled(!model.isLoaded || model.isSaving)
            }
#if os(macOS)
            .formStyle(.grouped)
            .frame(minWidth: 460, minHeight: 480)
#endif
            .navigationTitle("Edit Profile")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(model.isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.isSaving ? "Saving…" : "Save") {
                        Task {
                            guard let resolvedTarget else {
                                model.errorMessage = "Your Account Changed. Reopen The Profile Editor."
                                return
                            }
                            if await model.save(target: resolvedTarget, images: images, removedImages: removedImages) {
                                if let record = model.savedRecord { onSaved(record) }
                                dismiss()
                            }
                        }
                    }
                    .disabled(!model.isLoaded || model.isSaving || !loadingImages.isEmpty)
                }
            }
            .interactiveDismissDisabled(model.isSaving)
            .task { await loadProfile() }
            .task(id: avatar) { await loadImage(avatar, key: "avatar") }
            .task(id: banner) { await loadImage(banner, key: "banner") }
        }
    }

    private func loadProfile() async {
        guard let resolvedTarget else {
            model.errorMessage = "Your Account Changed. Reopen The Profile Editor."
            return
        }
        await model.load(target: resolvedTarget)
    }

    private func loadImage(_ item: PhotosPickerItem?, key: String) async {
        guard let item else { return }
        let requestID = UUID()
        loadingImages[key] = requestID
        defer { if loadingImages[key] == requestID { loadingImages.removeValue(forKey: key) } }
        do {
            guard let data = try await item.loadTransferable(type: Data.self) else {
                throw SocialWireError.badResponse("The Selected Image Could Not Be Loaded.")
            }
            try Task.checkCancellation()
            images[key] = data
            removedImages.remove(key)
        } catch {
            if !Task.isCancelled { model.errorMessage = error.localizedDescription }
        }
    }
}
