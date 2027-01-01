import SwiftUI
import WorldKit

struct TileKey: Hashable, Sendable { let x: Int, z: Int }

/// The box chosen on the map, both corners included.
struct MapBox: Equatable {
    var minX: Int, minZ: Int, maxX: Int, maxZ: Int
    var width: Int { maxX - minX + 1 }
    var depth: Int { maxZ - minZ + 1 }
    static let limit = 256 // as in config.json

    enum Corner: CaseIterable { case northWest, northEast, southWest, southEast }

    /// Moves a corner to a block, stopping at the largest size a pack allows. The opposite corner stays put.
    mutating func move(_ corner: Corner, toX x: Int, z: Int) {
        if corner == .northWest || corner == .southWest { minX = min(max(x, maxX - Self.limit + 1), maxX) }
        else { maxX = max(min(x, minX + Self.limit - 1), minX) }
        if corner == .northWest || corner == .northEast { minZ = min(max(z, maxZ - Self.limit + 1), maxZ) }
        else { maxZ = max(min(z, minZ + Self.limit - 1), minZ) }
    }
}

@MainActor @Observable
final class MapModel {
    nonisolated static let tileSize = 128 // blocks, 8 chunks
    let world: World
    var dimension: WorldDimension { didSet { if dimension != oldValue { reset() } } }
    /// Block at the middle of the screen, and points per block.
    var center: CGPoint
    var scale = 2.0
    private(set) var tiles: [TileKey: Image?] = [:]
    private var wanted: [TileKey] = []
    private var loading: Set<TileKey> = []
    private var generation = 0

    init(world: World) {
        self.world = world
        dimension = world.start.dimension
        center = CGPoint(x: world.start.x, y: world.start.z)
    }

    private func reset() {
        generation += 1
        tiles = [:]
        wanted = []
        loading = []
    }

    func point(x: Double, z: Double, in size: CGSize) -> CGPoint {
        CGPoint(x: (x - center.x) * scale + size.width / 2, y: (z - center.y) * scale + size.height / 2)
    }

    func block(at point: CGPoint, in size: CGSize) -> (x: Int, z: Int) {
        (Int(((point.x - size.width / 2) / scale + center.x).rounded(.down)), Int(((point.y - size.height / 2) / scale + center.y).rounded(.down)))
    }

    func visibleTiles(in size: CGSize) -> [TileKey] {
        let a = block(at: .zero, in: size), b = block(at: CGPoint(x: size.width, y: size.height), in: size)
        return (a.z >> 7 ... b.z >> 7).flatMap { z in (a.x >> 7 ... b.x >> 7).map { TileKey(x: $0, z: z) } }
    }

    /// Loads what's on screen, nearest to the middle first.
    func load(in size: CGSize) {
        guard size.width > 0 else { return }
        let visible = visibleTiles(in: size)
        func distance(_ t: TileKey) -> Double {
            hypot((Double(t.x) + 0.5) * 128 - center.x, (Double(t.z) + 0.5) * 128 - center.y)
        }
        if tiles.count > 700 {
            for key in tiles.keys.sorted(by: { distance($0) > distance($1) }).prefix(tiles.count - 500) { tiles[key] = nil }
        }
        wanted = visible.filter { tiles[$0] == nil && !loading.contains($0) }.sorted { distance($0) > distance($1) }
        while loading.count < 4, startNext() {}
    }

    private func startNext() -> Bool {
        guard let key = wanted.popLast() else { return false }
        loading.insert(key)
        let (world, dimension, generation) = (world, dimension, generation)
        Task {
            let image = await Task.detached(priority: .userInitiated) { MapTile.draw(key, world, dimension) }.value
            guard generation == self.generation else { return }
            loading.remove(key)
            tiles.updateValue(image.map { Image(decorative: $0, scale: 1).interpolation(.none) }, forKey: key)
            _ = startNext()
        }
        return true
    }
}

enum MapTile {
    /// Draws one tile, or returns nil where nothing was ever generated.
    static func draw(_ key: TileKey, _ world: World, _ dimension: WorldDimension) -> CGImage? {
        let size = MapModel.tileSize
        // The Nether has a bedrock roof, so look below it.
        let ceiling = dimension == .nether ? 100 : Int.max
        var pixels = [UInt8](repeating: 0, count: size * size * 4)
        var isEmpty = true
        for cx in 0..<8 {
            // The row to the north is needed to shade slopes on the first line.
            var north = (try? world.surface(ChunkPosition(x: key.x * 8 + cx, z: key.z * 8 - 1), dimension, ceiling: ceiling))?.heights.suffix(16).map { $0 }
            for cz in 0..<8 {
                guard let s = try? world.surface(ChunkPosition(x: key.x * 8 + cx, z: key.z * 8 + cz), dimension, ceiling: ceiling) else { north = nil; continue }
                isEmpty = false
                for i in 0..<256 {
                    guard let name = s.names[i] else { continue }
                    var color = BlockColors.color(name)
                    if s.waterDepth[i] > 0 {
                        color *= max(0.55, 1.1 - Float(s.waterDepth[i]) * 0.035)
                    } else {
                        let behind = i >= 16 ? s.heights[i - 16] : north?[i] ?? s.heights[i]
                        if behind != Int.min { color *= behind > s.heights[i] ? 0.78 : behind < s.heights[i] ? 1.14 : 1 }
                    }
                    let p = ((cz * 16 + i / 16) * size + cx * 16 + i % 16) * 4
                    for c in 0..<3 { pixels[p + c] = UInt8(min(max(color[c], 0), 1) * 255) }
                    pixels[p + 3] = 255
                }
                north = Array(s.heights.suffix(16))
            }
        }
        guard !isEmpty, let provider = CGDataProvider(data: Data(pixels) as CFData) else { return nil }
        return CGImage(width: size, height: size, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: size * 4,
                       space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
}
