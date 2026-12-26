import CoreTransferable
import Foundation
import UniformTypeIdentifiers

struct PodcastOPMLExport: Transferable {
    let data: Data

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .xml) { document in
            document.data
        }
    }
}
