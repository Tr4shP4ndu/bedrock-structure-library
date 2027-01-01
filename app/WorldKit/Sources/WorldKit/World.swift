import Foundation

public enum WorldDimension: Int32, CaseIterable, Sendable { case overworld, nether, end }

public struct BlockState: Hashable, Sendable {
    public let name: String
    /// The whole palette entry, ready to go into a structure file.
    public let nbt: NBT
    public var states: [NBT.Field] { nbt["states"]?.fields ?? [] }
    public var isAir: Bool { name == "minecraft:air" || name.isEmpty }
    public static let air = BlockState(nbt: .compound([.init("name", .string("minecraft:air")), .init("states", .compound([])), .init("version", .int(18_168_865))]))

    init(nbt: NBT) {
        name = nbt["name"]?.string ?? ""
        self.nbt = nbt
    }

    /// The same block with one more state, for telling kinds of it apart.
    func adding(_ state: String, _ value: String) -> BlockState {
        BlockState(nbt: .compound(nbt.fields.map { $0.name == "states" ? .init("states", .compound($0.value.fields + [.init(state, .string(value))])) : $0 }))
    }
}

/// 16 x 16 x 16 blocks. The second layer holds water inside other blocks.
public struct SubChunk: Sendable {
    public struct Layer: Sendable {
        public let palette: [BlockState]
        let indices: [UInt16]
        public func block(_ x: Int, _ y: Int, _ z: Int) -> BlockState { palette[index(x, y, z)] }
        func index(_ x: Int, _ y: Int, _ z: Int) -> Int { Int(indices[x << 8 | z << 4 | y]) }
    }
    public let layers: [Layer]

    init(_ data: Data) throws {
        var r = ByteReader(data)
        let version = try r.integer(UInt8.self)
        var count = 1
        switch version {
        case 1: break
        case 8: count = Int(try r.integer(UInt8.self))
        case 9: count = Int(try r.integer(UInt8.self)); _ = try r.integer(Int8.self)
        default: throw WorldError("This part of the world was saved by a very old version of Minecraft.")
        }
        layers = try (0..<count).map { _ in
            let bits = Int(try r.integer(UInt8.self) >> 1)
            var indices = [UInt16](repeating: 0, count: 4096)
            var paletteCount = 1
            if bits > 0 {
                guard bits <= 16 else { throw WorldError("Part of this world is damaged.") }
                let perWord = 32 / bits
                let words = try r.bytes((4096 + perWord - 1) / perWord * 4)
                let mask = UInt32(1) << bits - 1
                words.withUnsafeBytes { raw in
                    var i = 0
                    for w in 0..<raw.count / 4 {
                        var word = UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: w * 4, as: UInt32.self))
                        for _ in 0..<perWord where i < 4096 {
                            indices[i] = UInt16(word & mask)
                            word >>= bits
                            i += 1
                        }
                    }
                }
                paletteCount = Int(try r.integer(Int32.self))
            }
            guard paletteCount > 0, paletteCount <= 4096 else { throw WorldError("Part of this world is damaged.") }
            let palette = try (0..<paletteCount).map { _ in BlockState(nbt: try NBT.read(&r)) }
            guard indices.allSatisfy({ $0 < paletteCount }) else { throw WorldError("Part of this world is damaged.") }
            return Layer(palette: palette, indices: indices)
        }
    }
}

public struct ChunkPosition: Hashable, Sendable {
    public let x: Int, z: Int
    public init(x: Int, z: Int) { self.x = x; self.z = z }
}

/// What a map shows for one chunk, indexed by `z * 16 + x`.
public struct ChunkSurface: Sendable {
    public var names = [String?](repeating: nil, count: 256)
    public var heights = [Int](repeating: Int.min, count: 256)
    /// How many blocks of water cover the ground.
    public var waterDepth = [Int](repeating: 0, count: 256)
}

public final class World: Sendable {
    public let name: String
    /// Where the player last was, or the world's spawn point.
    public let start: (x: Int, z: Int, dimension: WorldDimension)
    private let db: LevelDB

    /// Unpacks an exported world into `folder`, which must be empty, and opens it.
    public static func open(archive: URL, unpackingInto folder: URL) throws -> World {
        try unpackWorld(archive, into: folder)
        return try World(folder: folder)
    }

    public init(folder: URL) throws {
        db = try LevelDB(folder: folder.appending(path: "db"))
        let level = (try? Data(contentsOf: folder.appending(path: "level.dat"))).flatMap { try? NBT.read($0.dropFirst(8)) }
        let nameFile = try? String(contentsOf: folder.appending(path: "levelname.txt"), encoding: .utf8)
        name = level?["LevelName"]?.string ?? nameFile?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "World"
        let player = try? db.value("~local_player").map { try NBT.read($0) }
        if let position = player?["Pos"]?.items, position.count == 3, let x = position[0].integer, let z = position[2].integer {
            let id = player?["DimensionId"]?.integer ?? 0
            start = (x, z, WorldDimension(rawValue: Int32(clamping: id)) ?? .overworld)
        } else {
            start = (level?["SpawnX"]?.integer ?? 0, level?["SpawnZ"]?.integer ?? 0, .overworld)
        }
    }

    private func key(_ chunk: ChunkPosition, _ dimension: WorldDimension, _ tag: UInt8) -> Data {
        var key = Data()
        key.append(little: Int32(truncatingIfNeeded: chunk.x))
        key.append(little: Int32(truncatingIfNeeded: chunk.z))
        if dimension != .overworld { key.append(little: dimension.rawValue) }
        key.append(tag)
        return key
    }

    /// The chunk's blocks by height: section 0 starts at y 0, section -4 at y -64. Empty if it was never generated.
    public func subChunks(_ chunk: ChunkPosition, _ dimension: WorldDimension) throws -> [Int: SubChunk] {
        try rawSections(chunk, dimension).mapValues { try SubChunk($0) }
    }

    /// The same, not unpacked yet.
    func rawSections(_ chunk: ChunkPosition, _ dimension: WorldDimension) throws -> [Int: Data] {
        let prefix = key(chunk, dimension, 47)
        var result: [Int: Data] = [:]
        for (key, value) in try db.entries(prefix: prefix) where key.count == prefix.count + 1 {
            result[Int(Int8(bitPattern: key[key.endIndex - 1]))] = value
        }
        return result
    }

    /// Chests, signs, beds and other blocks with extra data.
    func blockEntities(_ chunk: ChunkPosition, _ dimension: WorldDimension) throws -> [NBT] {
        let key = key(chunk, dimension, 49)
        guard let data = try db.entries(prefix: key)[key] else { return [] }
        var r = ByteReader(data)
        var result: [NBT] = []
        while !r.isAtEnd { result.append(try NBT.read(&r)) }
        return result
    }

    /// The highest block of each column, or nil if the chunk was never generated.
    /// - Parameter ceiling: ignores everything above this height, to see under the Nether's roof.
    public func surface(_ chunk: ChunkPosition, _ dimension: WorldDimension, ceiling: Int = .max) throws -> ChunkSurface? {
        let sections = try subChunks(chunk, dimension)
        if sections.isEmpty { return nil }
        var result = ChunkSurface()
        var open = Array(0..<256)
        for (sectionY, section) in sections.sorted(by: { $0.key > $1.key }) {
            guard let layer = section.layers.first, sectionY * 16 <= ceiling else { continue }
            let kinds = layer.palette.map { $0.isAir ? 0 : ["minecraft:water", "minecraft:flowing_water"].contains($0.name) ? 1 : 2 }
            if !kinds.contains(where: { $0 > 0 }) { continue }
            open.removeAll { column in
                let x = column & 15, z = column >> 4
                for y in stride(from: 15, through: 0, by: -1) where sectionY * 16 + y <= ceiling {
                    let i = layer.index(x, y, z)
                    if kinds[i] == 0 { continue }
                    if result.names[column] == nil {
                        result.names[column] = layer.palette[i].name
                        result.heights[column] = sectionY * 16 + y
                    }
                    if kinds[i] == 2 { return true }
                    result.waterDepth[column] += 1
                }
                return false
            }
            if open.isEmpty { break }
        }
        return result
    }
}
