import PhotosUI
import SwiftUI

struct EditProfileView: View {
    let did: String
    let onSaved: ([String: JSONValue]) -> Void
    @Environment(SocialWireAppModel.self) private var appModel
    @Environment(\.dismiss) private var dismiss
    @State private var model = ProfileEditorModel()
    @State private var avatar: PhotosPickerItem?
    @State private var banner: PhotosPickerItem?
    @State private var images: [String: Data] = [:]
    @State private var removedImages: Set<String> = []
    @State private var loadingImages: [String: UUID] = [:]

    var body: some View {
        let avatarLabel = images["avatar"] == nil ? "Choose Profile Photo" : "Profile Photo Selected"
        let bannerLabel = images["banner"] == nil ? "Choose Banner" : "Banner Selected"
        NavigationStack {
            Form {
                if model.isLoading { ProgressView("Loading Profile") }
                if let error = model.errorMessage {
                    Text(error).foregroundStyle(.red)
                    if !model.isLoaded {
                        Button("Try Again") { Task { await model.load(appModel: appModel, did: did) } }
                    }
                }
                Section("Profile") {
                    TextField("Display Name", text: $model.displayName)
                    TextField("Bio", text: $model.bio, axis: .vertical).lineLimit(3...8)
                    TextField("Pronouns", text: $model.pronouns)
                    TextField("Website", text: $model.website)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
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
            .navigationTitle("Edit Profile")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(model.isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.isSaving ? "Saving…" : "Save") {
                        Task {
                            if await model.save(appModel: appModel, did: did, images: images, removedImages: removedImages) {
                                if let record = model.savedRecord { onSaved(record) }
                                dismiss()
                            }
                        }
                    }
                    .disabled(!model.isLoaded || model.isSaving || !loadingImages.isEmpty)
                }
            }
            .interactiveDismissDisabled(model.isSaving)
            .task { await model.load(appModel: appModel, did: did) }
            .task(id: avatar) { await loadImage(avatar, key: "avatar") }
            .task(id: banner) { await loadImage(banner, key: "banner") }
        }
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
