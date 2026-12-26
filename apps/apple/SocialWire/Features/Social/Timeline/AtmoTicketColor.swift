import os
import SwiftUI

enum AtmoTicketColor {
    private static let cachedAccentNames = OSAllocatedUnfairLock<[String: String]>(initialState: [:])

    static func record(_ name: String?, for eventURI: String) {
        cachedAccentNames.withLock { cache in
            if let name, !name.isEmpty {
                cache[eventURI] = name
            } else {
                cache.removeValue(forKey: eventURI)
            }
        }
    }

    static func color(forEventURI eventURI: String) -> Color {
        let name = cachedAccentNames.withLock { $0[eventURI] }
        return color(for: name)
    }

    static func color(for name: String?) -> Color {
        let rgb: UInt
        switch name {
        case "rose": rgb = 0xe11d48
        case "red": rgb = 0xdc2626
        case "orange": rgb = 0xea580c
        case "amber": rgb = 0xd97706
        case "yellow": rgb = 0xa16207
        case "lime": rgb = 0x4d7c0f
        case "green": rgb = 0x16a34a
        case "emerald": rgb = 0x059669
        case "teal": rgb = 0x0d9488
        case "cyan": rgb = 0x0891b2
        case "sky": rgb = 0x0284c7
        case "blue": rgb = 0x2563eb
        case "indigo": rgb = 0x4f46e5
        case "violet": rgb = 0x7c3aed
        case "purple": rgb = 0x9333ea
        case "fuchsia": rgb = 0xc026d3
        default: rgb = 0xe60076
        }
        return Color(red: Double((rgb >> 16) & 255) / 255,
                     green: Double((rgb >> 8) & 255) / 255,
                     blue: Double(rgb & 255) / 255)
    }
}
