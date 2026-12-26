import SwiftUI

struct ArticleTagsField: View {
    @Binding var tags: [String]
    @Binding var pending: String

    static func validated(_ tags: [String], adding input: String) throws -> [String] {
        var result = tags
        for part in input.split(separator: ",") {
            let tag = part.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !tag.isEmpty, !result.contains(tag) else { continue }
            guard result.count < 100, tag.utf8.count <= 256 else {
                throw SocialWireError.badResponse("Use up to 100 tags, each no longer than 256 UTF-8 bytes.")
            }
            result.append(tag)
        }
        return result
    }

    var body: some View {
        TextField("Tags, Separated by Commas", text: $pending)
            .onSubmit {
                guard let updated = try? Self.validated(tags, adding: pending) else { return }
                tags = updated
                pending = ""
            }
        if !tags.isEmpty {
            ScrollView(.horizontal) {
                HStack {
                    ForEach(tags.indices, id: \.self) { index in
                        Button {
                            tags.remove(at: index)
                        } label: {
                            HStack {
                                Text(tags[index])
                                Image(systemName: "xmark")
                            }
                        }
                        .accessibilityLabel("Remove Tag \(tags[index])")
                    }
                }
            }
        }
    }
}
