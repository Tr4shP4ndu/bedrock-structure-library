import simd
import SwiftUI
import WorldKit

struct TileKey: Hashable, Sendable {
    let x: Int, z: Int
    /// Far tiles show four times as many blocks in each direction, for when the map is zoomed out.
    var isFar = false
    var blocks: Int { isFar ? 512 : 128 }
}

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
    /// Below this zoom, the map uses far tiles.
    static let farScale = 0.25
    let world: World
    var dimension: WorldDimension { didSet { if dimension != oldValue { reset() } } }
    /// Block at the middle of the screen, and points per block.
    var center: CGPoint
    var scale = 2.0
    private(set) var tiles: [TileKey: Image?] = [:]
    /// Everywhere the world was generated, as pictures with one pixel for each chunk. Drawn under the tiles.
    private(set) var overview: [TileKey: Image] = [:]
    nonisolated static let overviewBlocks = 2048
    /// Groups of chunks with blocks. Nil until the world has been searched.
    private(set) var places: [WorldIndex.Place]?
    private var index: WorldIndex?
    private var filled: Set<TileKey> = []
    private var wanted: [TileKey] = []
    private var loading: Set<TileKey> = []
    private var generation = 0

    init(world: World) {
        self.world = world
        dimension = world.start.dimension
        center = CGPoint(x: world.start.x, y: world.start.z)
        Task { [weak self] in
            // Without it, the map still works, only without the places.
            let index = await Task.detached(priority: .utility) { try? world.index() }.value
            self?.index = index
            self?.findPlaces()
        }
    }

    private func findPlaces() {
        guard let index else { return }
        Task { [dimension] in
            let (places, pictures, filled) = await Task.detached(priority: .userInitiated) {
                let chunks = index.chunks[dimension] ?? [:]
                let filled = Set(chunks.lazy.filter(\.value).flatMap { [TileKey(x: $0.key.x >> 3, z: $0.key.z >> 3), TileKey(x: $0.key.x >> 5, z: $0.key.z >> 5, isFar: true)] })
                return (index.places(in: dimension), MapTile.overview(chunks), filled)
            }.value
            guard dimension == self.dimension else { return }
            self.places = places
            self.filled = filled
            overview = pictures.mapValues { Image(decorative: $0, scale: 1).interpolation(.none) }
        }
    }

    // ---- Places ----

    /// The smallest zoom: far enough to see everything at once.
    func smallestScale(in size: CGSize) -> Double {
        guard let all = bounds else { return Self.farScale }
        return min(max(min(size.width / all.width, size.height / all.height) * 0.7, 0.002), Self.farScale)
    }

    private var bounds: CGRect? {
        guard let places, let first = places.first else { return nil }
        func rect(_ p: WorldIndex.Place) -> CGRect { CGRect(x: p.min.x, y: p.min.z, width: p.width, height: p.depth) }
        return places.dropFirst().reduce(rect(first)) { $0.union(rect($1)) }
    }

    func showEverything(in size: CGSize) {
        guard let bounds else { return }
        center = CGPoint(x: bounds.midX, y: bounds.midY)
        scale = smallestScale(in: size)
    }

    func go(to place: WorldIndex.Place, in size: CGSize) {
        let isWide = place.width > 1500 || place.depth > 1500
        // A place as large as a whole landscape is shown from its middle, not from so far that nothing can be made out.
        scale = isWide ? 1 : min(max(min(size.width / Double(place.width), size.height / Double(place.depth)) * 0.8, 0.3), 4)
        center = isWide ? CGPoint(x: place.center.x * 16 + 8, y: place.center.z * 16 + 8) : CGPoint(x: (place.min.x + place.max.x + 1) / 2, y: (place.min.z + place.max.z + 1) / 2)
    }

    /// Goes to the closest chunk with blocks, keeping the zoom unless it is very far out or close.
    func goToClosest() {
        guard let chunk = places?.map({ $0.closest(x: center.x, z: center.y) }).min(by: { $0.distance < $1.distance })?.chunk else { return }
        center = CGPoint(x: chunk.x * 16 + 8, y: chunk.z * 16 + 8)
        scale = min(max(scale, 0.5), 4)
    }

    /// Whether there are no blocks anywhere on the screen.
    func isLost(in size: CGSize) -> Bool {
        guard let places, !places.isEmpty, size.width > 0 else { return false }
        return !visibleTiles(in: size).contains { filled.contains($0) }
    }

    /// Places that are too small on the screen to notice.
    func dots(in size: CGSize) -> [(place: WorldIndex.Place, point: CGPoint)] {
        let screen = CGRect(origin: .zero, size: size).insetBy(dx: -10, dy: -10)
        var dots: [(place: WorldIndex.Place, point: CGPoint)] = []
        for place in places ?? [] where Double(max(place.width, place.depth)) * scale < 24 && dots.count < 400 {
            let spot = point(x: Double(place.center.x * 16 + 8), z: Double(place.center.z * 16 + 8), in: size)
            if screen.contains(spot) { dots.append((place, spot)) }
        }
        return dots
    }

    private func reset() {
        generation += 1
        tiles = [:]
        wanted = []
        loading = []
        overview = [:]
        places = nil
        filled = []
        findPlaces()
    }

    func point(x: Double, z: Double, in size: CGSize) -> CGPoint {
        CGPoint(x: (x - center.x) * scale + size.width / 2, y: (z - center.y) * scale + size.height / 2)
    }

    func block(at point: CGPoint, in size: CGSize) -> (x: Int, z: Int) {
        (Int(((point.x - size.width / 2) / scale + center.x).rounded(.down)), Int(((point.y - size.height / 2) / scale + center.y).rounded(.down)))
    }

    func visibleTiles(in size: CGSize) -> [TileKey] {
        let a = block(at: .zero, in: size), b = block(at: CGPoint(x: size.width, y: size.height), in: size)
        let isFar = scale < Self.farScale, shift = isFar ? 9 : 7
        return (a.z >> shift ... b.z >> shift).flatMap { z in (a.x >> shift ... b.x >> shift).map { TileKey(x: $0, z: z, isFar: isFar) } }
    }

    /// Loads what's on screen, nearest to the middle first.
    func load(in size: CGSize) {
        guard size.width > 0 else { return }
        var visible = visibleTiles(in: size)
        // So far out, most of the screen can be empty.
        if !filled.isEmpty { visible.removeAll { !filled.contains($0) } }
        func distance(_ t: TileKey) -> Double {
            hypot((Double(t.x) + 0.5) * Double(t.blocks) - center.x, (Double(t.z) + 0.5) * Double(t.blocks) - center.y)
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
    static func draw(_ key: TileKey, _ world: World, _ dimension: WorldDimension) -> CGImage? {
        draw(ChunkPosition(x: key.x * key.blocks / 16, z: key.z * key.blocks / 16), count: key.blocks / 16, detail: key.isFar ? 4 : 16, world, dimension)
    }

    /// Draws a square of chunks, or returns nil where nothing was ever generated. `detail` is how many pixels a chunk gets in each direction.
    static func draw(_ corner: ChunkPosition, count: Int, detail: Int, _ world: World, _ dimension: WorldDimension) -> CGImage? {
        // The Nether has a bedrock roof, so look below it.
        let ceiling = dimension == .nether ? 100 : Int.max, size = count * detail, step = 16 / detail
        var pixels = [UInt8](repeating: 0, count: size * size * 4)
        var isEmpty = true
        for cx in 0..<count {
            // The row to the north is needed to shade slopes on the first line.
            var north = (try? world.surface(ChunkPosition(x: corner.x + cx, z: corner.z - 1), dimension, ceiling: ceiling))?.heights.suffix(16).map { $0 }
            for cz in 0..<count {
                guard let s = try? world.surface(ChunkPosition(x: corner.x + cx, z: corner.z + cz), dimension, ceiling: ceiling) else { north = nil; continue }
                isEmpty = false
                var sums = [SIMD4<Float>](repeating: .zero, count: detail * detail)
                for i in 0..<256 {
                    guard let name = s.names[i] else { continue }
                    var color = BlockColors.color(name)
                    if s.waterDepth[i] > 0 {
                        color *= max(0.55, 1.1 - Float(s.waterDepth[i]) * 0.035)
                    } else {
                        let behind = i >= 16 ? s.heights[i - 16] : north?[i] ?? s.heights[i]
                        if behind != Int.min { color *= behind > s.heights[i] ? 0.78 : behind < s.heights[i] ? 1.14 : 1 }
                    }
                    sums[i / 16 / step * detail + i % 16 / step] += SIMD4(color.clamped(lowerBound: .zero, upperBound: .one), 1)
                }
                for (i, sum) in sums.enumerated() where sum.w > 0 {
                    let p = ((cz * detail + i / detail) * size + cx * detail + i % detail) * 4
                    for c in 0..<3 { pixels[p + c] = UInt8(sum[c] / sum.w * 255) }
                    pixels[p + 3] = 255
                }
                north = Array(s.heights.suffix(16))
            }
        }
        return isEmpty ? nil : image(pixels, size)
    }

    /// Dark grey for every chunk that was generated.
    static func overview(_ chunks: [ChunkPosition: Bool]) -> [TileKey: CGImage] {
        let size = MapModel.overviewBlocks / 16
        return Dictionary(grouping: chunks) { TileKey(x: $0.key.x >> 7, z: $0.key.z >> 7) }.compactMapValues { group in
            var pixels = [UInt8](repeating: 0, count: size * size * 4)
            for (chunk, _) in group {
                let p = ((chunk.z & 127) * size + (chunk.x & 127)) * 4
                for c in 0..<3 { pixels[p + c] = 42 }
                pixels[p + 3] = 255
            }
            return image(pixels, size)
        }
    }

    private static func image(_ pixels: [UInt8], _ size: Int) -> CGImage? {
        guard let provider = CGDataProvider(data: Data(pixels) as CFData) else { return nil }
        return CGImage(width: size, height: size, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: size * 4,
                       space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
}
