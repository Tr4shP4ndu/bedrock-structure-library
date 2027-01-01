import Foundation

/// Every chunk that was ever generated, and whether there are blocks in it.
public struct WorldIndex: Sendable {
    public internal(set) var chunks: [WorldDimension: [ChunkPosition: Bool]] = [:]

    /// A group of chunks with blocks, apart from all others.
    public struct Place: Identifiable, Sendable {
        /// The largest places come first, so this is also their rank.
        public let id: Int
        public let chunks: [ChunkPosition]
        /// The first and last block of the area.
        public let min: (x: Int, z: Int), max: (x: Int, z: Int)
        /// A chunk with blocks, as close to the middle as possible.
        public let center: ChunkPosition
        public var width: Int { max.x - min.x + 1 }
        public var depth: Int { max.z - min.z + 1 }

        /// The chunk closest to a block, and how many blocks away its middle is.
        public func closest(x: Double, z: Double) -> (chunk: ChunkPosition, distance: Double) {
            chunks.map { ($0, hypot(Double($0.x * 16 + 8) - x, Double($0.z * 16 + 8) - z)) }.min { $0.1 < $1.1 }!
        }
    }

    /// Chunks belong to the same place if there are at most a few empty ones between them.
    public func places(in dimension: WorldDimension) -> [Place] {
        var cells: [ChunkPosition: [ChunkPosition]] = [:] // squares of 3 chunks
        for (chunk, hasBlocks) in chunks[dimension] ?? [:] where hasBlocks {
            cells[ChunkPosition(x: Int((Double(chunk.x) / 3).rounded(.down)), z: Int((Double(chunk.z) / 3).rounded(.down))), default: []].append(chunk)
        }
        var groups: [[ChunkPosition]] = []
        while let first = cells.first {
            cells[first.key] = nil
            var group = first.value, next = [first.key]
            while let cell = next.popLast() {
                for dz in -1...1 {
                    for dx in -1...1 {
                        let key = ChunkPosition(x: cell.x + dx, z: cell.z + dz)
                        if let more = cells.removeValue(forKey: key) { group += more; next.append(key) }
                    }
                }
            }
            groups.append(group)
        }
        func bounds(_ group: [ChunkPosition]) -> (x: (Int, Int), z: (Int, Int)) {
            group.reduce(((Int.max, Int.min), (Int.max, Int.min))) { (($0.0.0 < $1.x ? $0.0.0 : $1.x, $0.0.1 > $1.x ? $0.0.1 : $1.x), ($0.1.0 < $1.z ? $0.1.0 : $1.z, $0.1.1 > $1.z ? $0.1.1 : $1.z)) }
        }
        return groups.sorted { a, b in
            if a.count != b.count { return a.count > b.count }
            let (a, b) = (bounds(a), bounds(b)) // the same order every time
            return (a.x.0, a.z.0) < (b.x.0, b.z.0)
        }.enumerated().map { id, group in
            let (x, z) = bounds(group)
            let middle = (x: Double(group.reduce(0) { $0 + $1.x }) / Double(group.count), z: Double(group.reduce(0) { $0 + $1.z }) / Double(group.count))
            let center = group.min { hypot(Double($0.x) - middle.x, Double($0.z) - middle.z) < hypot(Double($1.x) - middle.x, Double($1.z) - middle.z) }!
            return Place(id: id, chunks: group, min: (x.0 * 16, z.0 * 16), max: (x.1 * 16 + 15, z.1 * 16 + 15), center: center)
        }
    }
}

extension World {
    /// Finds all chunks. This goes through the whole world, so it can take a few seconds.
    public func index() throws -> WorldIndex {
        struct Section: Hashable { let x: Int32, z: Int32, dimension: Int32, y: UInt8 }
        final class Found: @unchecked Sendable { // only used inside `lock`
            var sections: [Section: (sequence: UInt64, hasBlocks: Bool)] = [:]
            let lock = NSLock()
        }
        let found = Found()
        try db.scan { entries in
            var part: [(Section, UInt64, Bool)] = []
            for (key, sequence, size) in entries {
                guard key.count == 9 || key.count == 10 || key.count == 13 || key.count == 14 else { continue }
                var r = ByteReader(key)
                let x = try r.integer(Int32.self), z = try r.integer(Int32.self)
                let dimension = key.count > 10 ? try r.integer(Int32.self) : 0
                guard WorldDimension(rawValue: dimension) != nil else { continue }
                let tag = try r.integer(UInt8.self)
                if tag == 47, key.count == 10 || key.count == 14 {
                    // A part with only air takes fewer bytes than this.
                    part.append((Section(x: x, z: z, dimension: dimension, y: try r.integer(UInt8.self)), sequence, size > 100))
                } else if tag == 44 || tag == 118, key.count == 9 || key.count == 13 { // its version, which every chunk has
                    part.append((Section(x: x, z: z, dimension: dimension, y: 128), sequence, false))
                }
            }
            found.lock.withLock {
                for (section, sequence, hasBlocks) in part where found.sections[section].map({ $0.sequence < sequence }) ?? true {
                    found.sections[section] = (sequence, hasBlocks)
                }
            }
        }
        var index = WorldIndex()
        for (section, state) in found.sections {
            let chunk = ChunkPosition(x: Int(section.x), z: Int(section.z)), dimension = WorldDimension(rawValue: section.dimension)!
            index.chunks[dimension, default: [:]][chunk, default: false] = state.hasBlocks || index.chunks[dimension]?[chunk] == true
        }
        return index
    }
}
