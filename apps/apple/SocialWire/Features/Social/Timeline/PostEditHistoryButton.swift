import SwiftUI

struct PostEditHistoryButton: View {
    @Environment(\.socialTerms) private var terms
    let edit: PostManagementStore.Edit
    @State private var showsOriginal = false

    var body: some View {
        Button("Edited", systemImage: "pencil") { showsOriginal = true }
            .font(.caption)
            .sheet(isPresented: $showsOriginal) {
                NavigationStack {
                    ScrollView { Text(edit.originalText).frame(maxWidth: .infinity, alignment: .leading).padding() }
                        .navigationTitle("Original \(terms.post.rawValue)")
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showsOriginal = false } } }
                }
            }
    }
}
