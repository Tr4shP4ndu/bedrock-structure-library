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
        /// Only for real block models.
        public var uvs: [SIMD2<Float>] = []
        public var indices: [UInt32] = []
    }
    public internal(set) var solid = Part()
    public internal(set) var clear = Part()
    /// The highest block of each column by `z * size + x`, or `Int16.min` where there is none.
    public internal(set) var heights = [Int16](repeating: .min, count: size * size)
    /// The lowest and highest block that is drawn. Nil if there are none.
    public internal(set) var range: ClosedRange<Int>?
}

/// The blocks of one tile, ready to be drawn with real models once those are made.
public struct TerrainBlocks: Sendable {
    public internal(set) var kinds: [BlockVariant] = []
    /// One more than the position in `kinds`, 0 for nothing and -1 for what is too deep to see. In the order z, x, y, with one more on every side.
    var blocks: [Int32]
    var liquids: [Int32]
    let low: Int, tall: Int
    /// First and last height to draw in each column, by `z * size + x`.
    var spans: [ClosedRange<Int>?]
}

/// Turns a world into terrain to look at, a tile at a time. Can be used from several threads at once.
public final class Terrain: @unchecked Sendable { // The tables are only used inside `lock`, and the cache is thread-safe.
    private let world: World
    private let dimension: WorldDimension
    private let ceiling: Int
    private let color: @Sendable (String) -> SIMD3<Float>
    private let lock = NSLock()
    private var ids: [BlockState: UInt16] = [:]
    private var states: [BlockState] = [.air, .air]
    private var looks: [Look] = [Look(.air, .zero)]
    /// What each block is when drawn simply: itself, water, or nothing.
    private var simple: [UInt16] = [0, 1]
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
        var sections: [Int: Section] = [:]
        /// The highest block drawn simply, the highest of all, and the highest that can't be seen through.
        var heights = [Int](repeating: .min, count: 256), tops = [Int](repeating: .min, count: 256), floors = [Int](repeating: .min, count: 256)
        let lock = NSLock()
        init(raw: [Int: Data]) { self.raw = raw }
    }

    /// Blocks by `x << 8 | z << 4 | y`. Empty if there are none, and `wet` also if no block has water inside.
    private struct Section { var blocks: [UInt16] = [], wet: [UInt16] = [] }

    private func id(_ state: BlockState) -> UInt16 {
        if state.isAir { return 0 }
        return lock.withLock {
            if let id = ids[state] { return id }
            var look = Look(state, color(state.name))
            let name = state.name.replacingOccurrences(of: "minecraft:", with: "")
            // Small plants cost more to draw than they add.
            if ["short_grass", "tallgrass", "tall_grass", "fern", "large_fern"].contains(name) { look.boxes = [] }
            guard looks.count < Int(UInt16.max) else { return 0 }
            let id = UInt16(looks.count)
            looks.append(look)
            states.append(state)
            simple.append(look.isWater || ["seagrass", "kelp"].contains(name) || name.hasPrefix("coral") || name.hasSuffix("_coral") ? waterID : look.boxes.isEmpty ? 0 : id)
            ids[state] = id
            return id
        }
    }

    /// Nil if the section is empty.
    private func section(_ chunk: Chunk, _ y: Int) -> Section? {
        guard let data = chunk.raw[y], y * 16 <= ceiling else { return nil }
        return chunk.lock.withLock {
            if let known = chunk.sections[y] { return known.blocks.isEmpty ? nil : known }
            var section = Section()
            // A damaged section is left out, so the rest can still be seen.
            let layers = ((try? SubChunk(data).layers) ?? []).prefix(2).map { layer -> [UInt16] in
                let table = layer.palette.map(id)
                if table.allSatisfy({ $0 == 0 }) { return [] }
                var blocks = layer.indices.map { table[Int($0)] }
                if y * 16 + 15 > ceiling { for i in blocks.indices where y * 16 + i & 15 > ceiling { blocks[i] = 0 } }
                return blocks
            }
            if let blocks = layers.first { section.blocks = blocks }
            if layers.count > 1, !section.blocks.isEmpty { section.wet = layers[1] }
            chunk.sections[y] = section
            return section.blocks.isEmpty ? nil : section
        }
    }

    private func chunk(_ x: Int, _ z: Int) -> Chunk? {
        let key = "\(x)/\(z)" as NSString
        if let known = chunks.object(forKey: key) { return known.raw.isEmpty ? nil : known }
        let chunk = Chunk(raw: (try? world.rawSections(ChunkPosition(x: x, z: z), dimension)) ?? [:])
        var open = Array(0..<256)
        for y in chunk.raw.keys.sorted(by: >) where !open.isEmpty {
            guard let blocks = section(chunk, y)?.blocks else { continue }
            let (looks, simple) = lock.withLock { (looks, simple) }
            open.removeAll { column in
                let start = (column & 15) << 8 | (column >> 4) << 4
                for i in stride(from: 15, through: 0, by: -1) where blocks[start + i] != 0 {
                    let id = Int(blocks[start + i]), y = y * 16 + i
                    if chunk.tops[column] == .min { chunk.tops[column] = y }
                    if chunk.heights[column] == .min, simple[id] != 0 { chunk.heights[column] = y }
                    if looks[id].hides { chunk.floors[column] = y; return true }
                }
                return false
            }
        }
        chunks.setObject(chunk, forKey: key)
        return chunk.raw.isEmpty ? nil : chunk
    }

    /// What to draw of a tile: a copy of its blocks with one more on every side, and from where to where in each column.
    private struct Area {
        var heights = [Int16](repeating: .min, count: TerrainTile.size * TerrainTile.size)
        var spans = [ClosedRange<Int>?](repeating: nil, count: TerrainTile.size * TerrainTile.size)
        /// In the order z, x, y.
        var blocks: [UInt16] = [], wet: [UInt16] = []
        var low = 0, tall = 0
    }

    /// Nil where nothing was ever generated. `isDetailed` also sees through water and glass, and keeps small plants.
    private func area(_ key: TerrainKey, isDetailed: Bool) -> Area? {
        let size = TerrainTile.size, reach = Self.reach, wide = 64 // the tile with a chunk on every side
        let corner = (x: key.x * 2 - 1, z: key.z * 2 - 1)
        let around = (0..<16).map { chunk(corner.x + $0 % 4, corner.z + $0 / 4) }
        guard [5, 6, 9, 10].contains(where: { around[$0] != nil }) else { return nil }

        // Int.max where the world ends, so that isn't taken for a deep hole.
        var ground = [Int](repeating: .max, count: wide * wide)
        for (c, chunk) in around.enumerated() {
            guard let chunk else { continue }
            let floors = isDetailed ? chunk.floors : chunk.heights
            for i in 0..<256 { ground[(c / 4 * 16 + i / 16) * wide + c % 4 * 16 + i % 16] = floors[i] }
        }
        // The lowest ground nearby: first along x, then along z.
        var along = ground, lowest = ground
        for z in 0..<wide { for x in reach..<wide - reach { along[z * wide + x] = ground[z * wide + x - reach ... z * wide + x + reach].min()! } }
        for z in reach..<wide - reach { for x in 0..<wide { lowest[z * wide + x] = (-reach...reach).map { along[(z + $0) * wide + x] }.min()! } }

        var area = Area()
        let bottom = around.compactMap { $0?.raw.keys.min() }.min()! * 16
        var low = Int.max, high = Int.min
        for z in 0..<size {
            for x in 0..<size {
                guard let chunk = around[(z / 16 + 1) * 4 + x / 16 + 1] else { continue }
                let c = z % 16 * 16 + x % 16, top = isDetailed ? chunk.tops[c] : chunk.heights[c]
                if chunk.heights[c] != .min { area.heights[z * size + x] = Int16(chunk.heights[c]) }
                if top == .min { continue }
                let from = min(max(lowest[(z + 16) * wide + x + 16], bottom), top)
                area.spans[z * size + x] = from...top
                low = min(low, from)
                high = max(high, top)
            }
        }
        guard low <= high else { return area }

        let tall = high - low + 3, row = size + 2, layer = row * tall
        area.low = low
        area.tall = tall
        area.blocks = [UInt16](repeating: 0, count: row * layer)
        if isDetailed { area.wet = area.blocks }
        for (c, chunk) in around.enumerated() {
            guard let chunk else { continue }
            let x0 = c % 4 * 16 - 15, z0 = c / 4 * 16 - 15 // in `blocks`
            for y in (low - 1) >> 4 ... (high + 1) >> 4 {
                guard max(x0, 0) < min(x0 + 16, row), max(z0, 0) < min(z0 + 16, row), let section = section(chunk, y) else { continue }
                let y0 = max(y * 16, low - 1), y1 = min(y * 16 + 15, high + 1)
                for z in max(z0, 0)..<min(z0 + 16, row) {
                    for x in max(x0, 0)..<min(x0 + 16, row) {
                        let from = (x - x0) << 8 | (z - z0) << 4, to = z * layer + x * tall - low + 1
                        for y in y0...y1 { area.blocks[to + y] = section.blocks[from | y & 15] }
                        if isDetailed, !section.wet.isEmpty { for y in y0...y1 { area.wet[to + y] = section.wet[from | y & 15] } }
                    }
                }
            }
        }
        return area
    }

    /// The height of the ground at a place, or of the closest ground within about 100 blocks.
    public func ground(x: Int, z: Int) -> Int? {
        for reach in 0...6 {
            var best: (away: Int, height: Int)?
            for cz in z >> 4 - reach ... z >> 4 + reach {
                for cx in x >> 4 - reach ... x >> 4 + reach where max(abs(cx - x >> 4), abs(cz - z >> 4)) == reach {
                    guard let heights = chunk(cx, cz)?.heights else { continue }
                    for i in 0..<256 where heights[i] != .min {
                        let dx = cx * 16 + i % 16 - x, dz = cz * 16 + i / 16 - z, away = dx * dx + dz * dz
                        if away < best?.away ?? .max { best = (away, heights[i]) }
                    }
                }
            }
            if let best { return best.height }
        }
        return nil
    }

    /// Builds one tile with simple colored shapes, or returns nil where nothing was ever generated.
    public func tile(_ key: TerrainKey) -> TerrainTile? {
        guard var area = area(key, isDetailed: false) else { return nil }
        let size = TerrainTile.size, tall = area.tall, low = area.low, layer = (size + 2) * tall
        var tile = TerrainTile()
        tile.heights = area.heights
        if tall > 0 { tile.range = low...low + tall - 3 }
        let (looks, simple) = lock.withLock { (looks, simple) }
        for i in area.blocks.indices { area.blocks[i] = simple[Int(area.blocks[i])] }
        let steps = [tall, -tall, 1, -1, layer, -layer]
        area.blocks.withUnsafeBufferPointer { blocks in
            for z in 0..<size {
                for x in 0..<size {
                    guard let span = area.spans[z * size + x] else { continue }
                    for y in span {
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

    // ---- Real models ----

    /// The kinds of blocks that can be seen in a tile, and where they are. Nil where there is nothing to draw.
    public func blocks(_ key: TerrainKey) -> TerrainBlocks? {
        guard let area = area(key, isDetailed: true), area.tall > 0 else { return nil }
        let size = TerrainTile.size, tall = area.tall, row = size + 2, layer = row * tall
        let (states, looks) = lock.withLock { (states, looks) }
        var made = TerrainBlocks(blocks: Array(repeating: 0, count: area.blocks.count), liquids: [], low: area.low, tall: tall, spans: area.spans)
        made.liquids = made.blocks
        var ids: [BlockVariant: Int32] = [:], plain: [UInt16: Int32] = [:], known: [[UInt16]: Int32] = [:], steps: [UInt16: [Vec]] = [:], beds: [Vec: String]?
        func id(_ variant: BlockVariant) -> Int32 {
            if let id = ids[variant] { return id }
            made.kinds.append(variant)
            ids[variant] = Int32(made.kinds.count)
            return Int32(made.kinds.count)
        }
        func plainID(_ state: UInt16) -> Int32 {
            if state == 0 { return 0 }
            if let id = plain[state] { return id }
            let new = id(BlockVariant(states[Int(state)]))
            plain[state] = new
            return new
        }
        for z in 0..<row {
            for x in 0..<row {
                // Around the tile, only what touches it matters. Its span is that of the closest column inside.
                let inside = min(max(z - 1, 0), size - 1) * size + min(max(x - 1, 0), size - 1)
                guard let span = area.spans[inside] else { continue }
                for h in 0..<tall {
                    let i = z * layer + x * tall + h, state = area.blocks[i], y = h + area.low - 1
                    if y < span.lowerBound {
                        if looks[Int(state)].hides { made.blocks[i] = -1 }
                        continue
                    }
                    made.liquids[i] = plainID(area.wet[i])
                    if state == 0 { continue }
                    let name = states[Int(state)].name
                    let near: [Vec]
                    if let found = steps[state] { near = found } else { near = Near.steps(for: name); steps[state] = near }
                    if name == "minecraft:bed" {
                        // A bed's color is in its extra data.
                        let colors = beds ?? bedColors(key)
                        beds = colors
                        if let color = colors[Vec(key.x * size + x - 1, y, key.z * size + z - 1)] { made.blocks[i] = id(BlockVariant(states[Int(state)].adding("slib_color", color))); continue }
                    }
                    if near.isEmpty { made.blocks[i] = plainID(state); continue }
                    let around = near.map { step -> UInt16 in
                        let (x, h, z) = (x + step.x, h + step.y, z + step.z)
                        return x >= 0 && z >= 0 && h >= 0 && x < row && z < row && h < tall ? area.blocks[z * layer + x * tall + h] : 0
                    }
                    let look = [state] + around
                    if let id = known[look] { made.blocks[i] = id; continue }
                    let new = id(BlockVariant(state: states[Int(state)], near: zip(near, around).filter { $1 != 0 }.map { .init(at: $0, state: states[Int($1)]) }))
                    known[look] = new
                    made.blocks[i] = new
                }
            }
        }
        return made
    }

    private func bedColors(_ key: TerrainKey) -> [Vec: String] {
        var colors: [Vec: String] = [:]
        for cz in -1...2 {
            for cx in -1...2 {
                for entity in (try? world.blockEntities(ChunkPosition(x: key.x * 2 + cx, z: key.z * 2 + cz), dimension)) ?? [] {
                    guard let color = entity["color"]?.integer, Near.colors.indices.contains(color),
                          let x = entity["x"]?.integer, let y = entity["y"]?.integer, let z = entity["z"]?.integer else { continue }
                    colors[Vec(x, y, z)] = Near.colors[color]
                }
            }
        }
        return colors
    }
}

extension TerrainBlocks {
    /// Draws the tile with real models. `ids` says which model belongs to each of `kinds`.
    public func drawn(_ models: BlockModels, ids: [Int]) -> (solid: TerrainTile.Part, clear: TerrainTile.Part) {
        let size = TerrainTile.size, layer = (size + 2) * tall
        let steps = [tall, -tall, 1, -1, layer, -layer]
        let table = [nil] + ids.map { models.models[$0] }
        var solid = TerrainTile.Part(), clear = TerrainTile.Part()
        for z in 0..<size {
            for x in 0..<size {
                guard let span = spans[z * size + x] else { continue }
                for y in span {
                    let i = (z + 1) * layer + (x + 1) * tall + y - low + 1, own = blocks[i], wet = liquids[i]
                    if own <= 0 && wet == 0 { continue }
                    // Most blocks are in the ground, with nothing to see.
                    let isCovered = steps.indices.map { side in
                        let next = blocks[i + steps[side]]
                        return next < 0 || table[Int(next)]?.covers[side ^ 1] == true
                    }
                    for kind in [own, wet] where kind > 0 {
                        guard let model = table[Int(kind)] else { continue }
                        for face in model.faces {
                            if let side = face.side {
                                if isCovered[side] { continue }
                                let n = i + steps[side]
                                if face.isClear, blocks[n] == kind || liquids[n] == kind { continue }
                            }
                            if face.isClear { clear.add(face, x, y, z) } else { solid.add(face, x, y, z) }
                        }
                    }
                }
            }
        }
        return (solid, clear)
    }
}

private extension TerrainTile.Part {
    mutating func add(_ face: BlockModels.Face, _ x: Int, _ y: Int, _ z: Int) {
        let start = UInt32(vertices.count), at = SIMD3(Float(x), Float(y), Float(z)), light = face.shade
        for c in 0..<4 {
            let p = at + face.corners[c]
            vertices.append(.init(x: p.x, y: p.y, z: p.z, red: light, green: light, blue: light))
            uvs.append(face.uvs[c])
        }
        indices.append(contentsOf: [start, start + 1, start + 2, start, start + 2, start + 3])
    }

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
