import SwiftUI

struct ProfilePinnedLinksView: View {
    let links: [ProfileLinkLoader.Link]

    var body: some View {
        if !links.isEmpty {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(links) { link in
                        Link(destination: link.destination) {
                            HStack(spacing: 7) {
                                AsyncImage(url: link.iconURL) { image in
                                    image.resizable().scaledToFit()
                                } placeholder: {
                                    Image(systemName: "link")
                                        .foregroundStyle(.secondary)
                                }
                                .frame(width: 24, height: 24)
                                .background(.fill.tertiary, in: .rect(cornerRadius: 5))
                                .clipShape(.rect(cornerRadius: 5))
                                .accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(link.title ?? link.destination.host ?? "")
                                        .font(.caption.weight(.semibold))
                                        .lineLimit(1)
                                    if link.title != nil, let host = link.destination.host {
                                        Text(host).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                                    }
                                }
                                Image(systemName: "arrow.up.forward")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                            .padding(.horizontal, 10)
                            .frame(minHeight: 44)
                            .background(.fill.quaternary, in: .rect(cornerRadius: 8))
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal)
            }
            .scrollIndicators(.hidden)
            .accessibilityLabel("Profile Links")
        }
    }
}
