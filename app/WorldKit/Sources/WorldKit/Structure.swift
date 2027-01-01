import Foundation

public struct Vec: Hashable, Sendable {
    public var x: Int, y: Int, z: Int
    public init(_ x: Int, _ y: Int, _ z: Int) { self.x = x; self.y = y; self.z = z }
}

/// A box of blocks, both corners included.
public struct Region: Hashable, Sendable {
    public var min: Vec, max: Vec
    public init(_ a: Vec, _ b: Vec) {
        min = Vec(Swift.min(a.x, b.x), Swift.min(a.y, b.y), Swift.min(a.z, b.z))
        max = Vec(Swift.max(a.x, b.x), Swift.max(a.y, b.y), Swift.max(a.z, b.z))
    }
    public var size: Vec { Vec(max.x - min.x + 1, max.y - min.y + 1, max.z - min.z + 1) }
    func contains(_ p: Vec) -> Bool {
        p.x >= min.x && p.x <= max.x && p.y >= min.y && p.y <= max.y && p.z >= min.z && p.z <= max.z
    }
}

/// Blocks copied out of a world.
public struct Structure: Sendable {
    public let region: Region
    public private(set) var palette: [BlockState] = [.air]
    /// Palette index per block, in the order structure files use: z fastest, then y, then x.
    public private(set) var blocks: [Int32]
    /// The same for water inside blocks; -1 where there is none.
    public private(set) var liquids: [Int32]
    var blockEntities: [Int: NBT] = [:]

    public init(world: World, dimension: WorldDimension, region: Region) throws {
        self.region = region
        let size = region.size
        blocks = Array(repeating: 0, count: size.x * size.y * size.z)
        liquids = Array(repeating: -1, count: blocks.count)
        var ids: [BlockState: Int32] = [.air: 0]
        for cx in region.min.x >> 4 ... region.max.x >> 4 {
            for cz in region.min.z >> 4 ... region.max.z >> 4 {
                try Task.checkCancellation()
                let chunk = ChunkPosition(x: cx, z: cz)
                for (cy, section) in try world.subChunks(chunk, dimension) {
                    let y0 = Swift.max(region.min.y, cy * 16), y1 = Swift.min(region.max.y, cy * 16 + 15)
                    if y0 > y1 { continue }
                    for (l, layer) in section.layers.prefix(2).enumerated() {
                        let map = layer.palette.map { state -> Int32 in
                            if state.isAir { return l == 0 ? 0 : -1 }
                            if let id = ids[state] { return id }
                            let id = Int32(palette.count)
                            palette.append(state)
                            ids[state] = id
                            return id
                        }
                        for x in Swift.max(region.min.x, cx * 16)...Swift.min(region.max.x, cx * 16 + 15) {
                            for y in y0...y1 {
                                for z in Swift.max(region.min.z, cz * 16)...Swift.min(region.max.z, cz * 16 + 15) {
                                    let id = map[layer.index(x & 15, y & 15, z & 15)]
                                    if l == 0 { blocks[index(x, y, z)] = id } else { liquids[index(x, y, z)] = id }
                                }
                            }
                        }
                    }
                }
                for entity in try world.blockEntities(chunk, dimension) {
                    guard let x = entity["x"]?.integer, let y = entity["y"]?.integer, let z = entity["z"]?.integer,
                          region.contains(Vec(x, y, z)) else { continue }
                    blockEntities[index(x, y, z)] = entity
                }
            }
        }
    }

    /// Opens a `.mcstructure` file.
    public init(file: Data) throws {
        let broken = WorldError("This isn't a readable .mcstructure file.")
        let root = try NBT.read(file)
        var body = root["structure"]
        if case .byteArray(let packed)? = body { body = try NBT.read(inflate(packed, windowBits: 15)) } // Minecraft 26.50+
        let size = root["size"]?.items.compactMap(\.integer) ?? []
        guard size.count == 3, size.allSatisfy({ (1...4096).contains($0) }), size[0] * size[1] * size[2] <= 1 << 24 else { throw broken }
        region = Region(Vec(0, 0, 0), Vec(size[0] - 1, size[1] - 1, size[2] - 1))
        let volume = size[0] * size[1] * size[2]
        let layers = body?["block_indices"]?.items.map { $0.items.compactMap(\.integer) } ?? []
        let states = body?["palette"]?["default"]?["block_palette"]?.items.map(BlockState.init) ?? []
        guard let first = layers.first, first.count == volume, !states.isEmpty,
              layers.allSatisfy({ $0.allSatisfy { $0 >= -1 && $0 < states.count } }) else { throw broken }
        // Air goes first here, so everything else moves up by one.
        palette += states
        blocks = first.map { $0 < 0 || states[$0].isAir ? 0 : Int32($0 + 1) }
        let second = layers.count > 1 && layers[1].count == volume ? layers[1] : Array(repeating: -1, count: volume)
        liquids = second.map { $0 < 0 || states[$0].isAir ? -1 : Int32($0 + 1) }
        for field in body?["palette"]?["default"]?["block_position_data"]?.fields ?? [] {
            if let i = Int(field.name), let data = field.value["block_entity_data"] { blockEntities[i] = data }
        }
    }

    /// The same structure with only some layers left, counted from 0 at the bottom. For viewing.
    public func showing(layers: ClosedRange<Int>) -> Structure {
        var copy = self
        let size = region.size
        for i in blocks.indices where !layers.contains(i / size.z % size.y) {
            copy.blocks[i] = 0
            copy.liquids[i] = -1
        }
        return copy
    }

    /// Position in `blocks` of a block given in world coordinates.
    public func index(_ x: Int, _ y: Int, _ z: Int) -> Int {
        let size = region.size
        return ((x - region.min.x) * size.y + y - region.min.y) * size.z + z - region.min.z
    }

    public var blockCount: Int { blocks.count { $0 != 0 } }

    /// This structure as a `.mcstructure` file.
    public func encoded() -> Data {
        let size = region.size
        func ints(_ values: [Int32]) -> NBT { .list(type: 3, values.map { .int($0) }) }
        func ints(_ v: Vec) -> NBT { ints([Int32(v.x), Int32(v.y), Int32(v.z)]) }
        // Air is only listed if it's used.
        var used: [Int32: Int32] = [:]
        var states: [NBT] = []
        func compact(_ id: Int32) -> Int32 {
            if id < 0 { return -1 }
            if let new = used[id] { return new }
            used[id] = Int32(states.count)
            states.append(palette[Int(id)].nbt)
            return Int32(states.count - 1)
        }
        let layers: NBT = .list(type: 9, [ints(blocks.map(compact)), ints(liquids.map(compact))])
        let extra = blockEntities.sorted { $0.key < $1.key }.map {
            NBT.Field(String($0.key), .compound([.init("block_entity_data", $0.value)]))
        }
        return NBT.compound([
            .init("format_version", .int(1)),
            .init("size", ints(size)),
            .init("structure", .compound([
                .init("block_indices", layers),
                .init("entities", .list(type: 10, [])),
                .init("palette", .compound([.init("default", .compound([
                    .init("block_palette", .list(type: 10, states)),
                    .init("block_position_data", .compound(extra)),
                ]))])),
            ])),
            .init("structure_world_origin", ints(region.min)),
        ]).encoded()
    }
}
