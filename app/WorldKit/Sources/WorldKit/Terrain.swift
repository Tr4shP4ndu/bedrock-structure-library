import Foundation
import simd

/// Where a tile of terrain is, counted in tiles.
public struct TerrainKey: Hashable, Sendable {
    public let x: Int, z: Int
    public init(x: Int, z: Int) { self.x = x; self.z = z }
}

/// A square of the world as seen from above and the sides. Positions count from the tile's corner at y 0.
public struct TerrainTile: Sendable {
    public static let size = 32 // blocks, 2 chunks

    /// 24 bytes, so large areas fit in memory and can go to the graphics chip as they are.
    public struct Vertex: Sendable {
        public var x: Float, y: Float, z: Float
        /// sRGB from 0 to 1.
        public var red: Float, green: Float, blue: Float
    }
    public struct Part: Sendable {
        public var vertices: [Vertex] = []
        public var indices: [UInt32] = []
    }
    public internal(set) var solid = Part()
    public internal(set) var clear = Part()
    /// The highest block of each column by `z * size + x`, or `Int16.min` where there is none.
    public internal(set) var heights = [Int16](repeating: .min, count: size * size)
}

/// Turns a world into terrain to look at, a tile at a time. Can be used from several threads at once.
public final class Terrain: @unchecked Sendable { // The tables are only used inside `lock`, and the cache is thread-safe.
    private let world: World
    private let dimension: WorldDimension
    private let ceiling: Int
    private let color: @Sendable (String) -> SIMD3<Float>
    private let lock = NSLock()
    private var ids: [BlockState: UInt16] = [:]
    private var looks: [Look] = [Look(.air, .zero)]
    private let waterID: UInt16 = 1
    private let chunks = NSCache<NSString, Chunk>()

    /// How far around a column lower ground is looked for. Nothing deeper than that ground is drawn, which leaves out caves.
    private static let reach = 6

    public init(world: World, dimension: WorldDimension, color: @escaping @Sendable (String) -> SIMD3<Float>) {
        self.world = world
        self.dimension = dimension
        self.color = color
        ceiling = dimension == .nether ? 100 : .max // as on the map, to see under the Nether's roof
        looks.append(.water(color("minecraft:water")))
        chunks.countLimit = 400
    }

    /// One chunk, with each section unpacked only when something in it can be seen.
    private final class Chunk {
        let raw: [Int: Data]
        var sections: [Int: [UInt16]] = [:]
        var heights = [Int](repeating: .min, count: 256)
        let lock = NSLock()
        init(raw: [Int: Data]) { self.raw = raw }
    }

    private func id(_ state: BlockState) -> UInt16 {
        if state.isAir { return 0 }
        return lock.withLock {
            if let id = ids[state] { return id }
            var look = Look(state, color(state.name))
            let name = state.name.replacingOccurrences(of: "minecraft:", with: "")
            // Small plants cost more to draw than they add.
            if ["short_grass", "tallgrass", "tall_grass", "fern", "large_fern"].contains(name) { look.boxes = [] }
            let id: UInt16
            if look.isWater || ["seagrass", "kelp"].contains(name) || name.hasPrefix("coral") || name.hasSuffix("_coral") { id = waterID }
            else if look.boxes.isEmpty || looks.count > Int(UInt16.max) - 1 { id = 0 }
            else { id = UInt16(looks.count); looks.append(look) }
            ids[state] = id
            return id
        }
    }

    /// The section's blocks by `x << 8 | z << 4 | y`, or nil if it is empty.
    private func section(_ chunk: Chunk, _ y: Int) -> [UInt16]? {
        guard let data = chunk.raw[y], y * 16 <= ceiling else { return nil }
        return chunk.lock.withLock {
            if let known = chunk.sections[y] { return known.isEmpty ? nil : known }
            var blocks: [UInt16] = []
            // A damaged section is left out, so the rest can still be seen.
            if let layer = try? SubChunk(data).layers.first {
                let table = layer.palette.map(id)
                if table.contains(where: { $0 != 0 }) {
                    blocks = layer.indices.map { table[Int($0)] }
                    if y * 16 + 15 > ceiling { for i in blocks.indices where y * 16 + i & 15 > ceiling { blocks[i] = 0 } }
                }
            }
            chunk.sections[y] = blocks
            return blocks.isEmpty ? nil : blocks
        }
    }

    private func chunk(_ x: Int, _ z: Int) -> Chunk? {
        let key = "\(x)/\(z)" as NSString
        if let known = chunks.object(forKey: key) { return known.raw.isEmpty ? nil : known }
        let chunk = Chunk(raw: (try? world.rawSections(ChunkPosition(x: x, z: z), dimension)) ?? [:])
        var open = Array(0..<256)
        for y in chunk.raw.keys.sorted(by: >) where !open.isEmpty {
            guard let blocks = section(chunk, y) else { continue }
            open.removeAll { column in
                let start = (column & 15) << 8 | (column >> 4) << 4
                for i in stride(from: 15, through: 0, by: -1) where blocks[start + i] != 0 {
                    chunk.heights[column] = y * 16 + i
                    return true
                }
                return false
            }
        }
        chunks.setObject(chunk, forKey: key)
        return chunk.raw.isEmpty ? nil : chunk
    }

    /// Builds one tile, or returns nil where nothing was ever generated.
    public func tile(_ key: TerrainKey) -> TerrainTile? {
        let size = TerrainTile.size, reach = Self.reach, wide = 64 // the tile with a chunk on every side
        let corner = (x: key.x * 2 - 1, z: key.z * 2 - 1)
        let around = (0..<16).map { chunk(corner.x + $0 % 4, corner.z + $0 / 4) }
        guard [5, 6, 9, 10].contains(where: { around[$0] != nil }) else { return nil }

        // Int.max where the world ends, so that isn't taken for a deep hole.
        var ground = [Int](repeating: .max, count: wide * wide)
        for (c, chunk) in around.enumerated() {
            guard let chunk else { continue }
            for i in 0..<256 { ground[(c / 4 * 16 + i / 16) * wide + c % 4 * 16 + i % 16] = chunk.heights[i] }
        }
        // The lowest ground nearby: first along x, then along z.
        var along = ground, lowest = ground
        for z in 0..<wide { for x in reach..<wide - reach { along[z * wide + x] = ground[z * wide + x - reach ... z * wide + x + reach].min()! } }
        for z in reach..<wide - reach { for x in 0..<wide { lowest[z * wide + x] = (-reach...reach).map { along[(z + $0) * wide + x] }.min()! } }

        var tile = TerrainTile()
        var low = Int.max, high = Int.min
        for z in 0..<size {
            for x in 0..<size {
                let i = (z + 16) * wide + x + 16
                guard ground[i] != .max, ground[i] != .min else { continue }
                tile.heights[z * size + x] = Int16(ground[i])
                low = min(low, lowest[i])
                high = max(high, ground[i])
            }
        }
        guard low <= high else { return tile }
        let bottom = around.compactMap { $0?.raw.keys.min() }.min()! * 16
        low = max(low, bottom)

        // The blocks that matter, with one more on every side, in the order y, x, z.
        let tall = high - low + 3, row = size + 2, layer = row * tall
        var blocks = [UInt16](repeating: 0, count: row * layer)
        for (c, chunk) in around.enumerated() {
            guard let chunk else { continue }
            let x0 = c % 4 * 16 - 15, z0 = c / 4 * 16 - 15 // in `blocks`
            for y in (low - 1) >> 4 ... (high + 1) >> 4 {
                guard max(x0, 0) < min(x0 + 16, row), max(z0, 0) < min(z0 + 16, row), let section = section(chunk, y) else { continue }
                let y0 = max(y * 16, low - 1), y1 = min(y * 16 + 15, high + 1)
                for z in max(z0, 0)..<min(z0 + 16, row) {
                    for x in max(x0, 0)..<min(x0 + 16, row) {
                        let from = (x - x0) << 8 | (z - z0) << 4, to = z * layer + x * tall - low + 1
                        for y in y0...y1 { blocks[to + y] = section[from | y & 15] }
                    }
                }
            }
        }

        let looks = lock.withLock { self.looks }
        let steps = [tall, -tall, 1, -1, layer, -layer]
        blocks.withUnsafeBufferPointer { blocks in
            for z in 0..<size {
                for x in 0..<size {
                    let i = (z + 16) * wide + x + 16
                    guard ground[i] != .max, ground[i] != .min else { continue }
                    for y in max(lowest[i], low)...ground[i] {
                        let at = (z + 1) * layer + (x + 1) * tall + y - low + 1
                        let id = blocks[at]
                        if id == 0 { continue }
                        let look = looks[Int(id)]
                        // A slight difference between blocks, or flat ground would look like paper.
                        let grain = look.isWater ? 1 : 0.95 + Float(((x + key.x * size) &* 73_856_093 ^ y &* 19_349_663 ^ (z + key.z * size) &* 83_492_791) >> 4 & 15) / 150
                        for (f, face) in Face.all.enumerated() {
                            let next = blocks[at + steps[f]]
                            let isCovered = looks[Int(next)].hides || look.isClear && next == id
                            if isCovered && look.isFull { continue }
                            // Water is solid here, as on the map, so the ground under it can be left out.
                            for box in look.boxes where !(isCovered && box.touches(f)) {
                                if look.isClear && !look.isWater { tile.clear.add(box, face, x, y, z, look.color, grain) } else { tile.solid.add(box, face, x, y, z, look.color, grain) }
                            }
                        }
                    }
                }
            }
        }
        return tile
    }
}

private extension TerrainTile.Part {
    mutating func add(_ box: Box, _ face: Face, _ x: Int, _ y: Int, _ z: Int, _ color: SIMD4<Float>, _ grain: Float) {
        let start = UInt32(vertices.count)
        let rgb = simd_clamp(SIMD3(color.x, color.y, color.z) * face.shade * grain, .zero, .one)
        for c in face.corners {
            vertices.append(.init(x: Float(x) + (c.x > 0 ? box.max.x : box.min.x), y: Float(y) + (c.y > 0 ? box.max.y : box.min.y),
                                  z: Float(z) + (c.z > 0 ? box.max.z : box.min.z), red: rgb.x, green: rgb.y, blue: rgb.z))
        }
        indices.append(contentsOf: [start, start + 1, start + 2, start, start + 2, start + 3])
    }
}
