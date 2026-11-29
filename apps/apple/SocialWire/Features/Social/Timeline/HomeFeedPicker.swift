import SwiftUI

struct HomeFeedPicker: View {
    let items: [HomeFeedItem]
    @Binding var selection: String

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal) {
                HStack(spacing: 4) {
                    ForEach(items) { item in
                        Button(item.title) {
                            selection = item.id
                        }
                        .font(.subheadline.weight(selection == item.id ? .semibold : .medium))
                        .foregroundStyle(selection == item.id ? Color.accentColor : .secondary)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .background {
                            if selection == item.id {
                                Capsule().fill(Color.accentColor.opacity(0.16))
                            }
                        }
                        .contentShape(.capsule)
                        .id(item.id)
                        .accessibilityAddTraits(selection == item.id ? .isSelected : [])
                    }
                }
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .onAppear { proxy.scrollTo(selection, anchor: .center) }
            .onChange(of: selection) { _, selectedID in
                withAnimation(.easeInOut(duration: 0.25)) {
                    proxy.scrollTo(selectedID, anchor: .center)
                }
            }
            .animation(.easeInOut(duration: 0.25), value: items)
            .animation(.easeInOut(duration: 0.25), value: selection)
        }
        // A horizontal ScrollView is vertically greedy; a fixed row height keeps the bar under
        // the toolbar one chip tall without asking SwiftUI for an unbounded ideal width.
        .frame(maxWidth: .infinity, minHeight: 36, maxHeight: 36, alignment: .leading)
    }
}
