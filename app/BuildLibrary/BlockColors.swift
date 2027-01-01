import Foundation
import simd

/// The average color of each block's top, in sRGB from 0 to 1.
enum BlockColors {
    private static let table: [String: SIMD3<Float>] = {
        guard let url = Bundle.main.url(forResource: "colors", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let hex = try? JSONDecoder().decode([String: String].self, from: data) else { return [:] }
        return hex.compactMapValues { UInt32($0, radix: 16) }.mapValues { rgb in
            SIMD3(Float(rgb >> 16 & 255), Float(rgb >> 8 & 255), Float(rgb & 255)) / 255
        }
    }()

    static func color(_ name: String) -> SIMD3<Float> {
        let short = name.replacingOccurrences(of: "minecraft:", with: "")
        if let color = table[short] { return color }
        // Blocks from add-ons, and blocks newer than the table, get a steady muted color of their own.
        let hash = short.utf8.reduce(UInt32(5381)) { ($0 &* 33) ^ UInt32($1) }
        return SIMD3(Float(hash & 63), Float(hash >> 6 & 63), Float(hash >> 12 & 63)) / 255 + 0.4
    }
}
