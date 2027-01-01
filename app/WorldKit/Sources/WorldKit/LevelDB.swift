import Foundation

/// A read-only view of Minecraft's database. Files are memory-mapped and only the blocks that are asked for are decompressed.
final class LevelDB: @unchecked Sendable { // Everything but the thread-safe cache is fixed after init.
    private struct Entry { let sequence: UInt64; let value: Data? }

    private final class Table {
        let number: Int, smallest: Data, largest: Data
        let file: Data
        /// Last key in each block, and where the block is.
        let index: [(key: Data, offset: Int, size: Int)]

        init(number: Int, smallest: Data, largest: Data, url: URL) throws {
            self.number = number
            self.smallest = smallest
            self.largest = largest
            file = try Data(contentsOf: url, options: .alwaysMapped)
            guard file.count >= 48, file.suffix(8) == Data([0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb]) else {
                throw WorldError("Part of this world is damaged (\(url.lastPathComponent)).")
            }
            var footer = ByteReader(file.suffix(48))
            _ = try footer.varint()
            _ = try footer.varint()
            let block = try Self.readBlock(file, footer.varint(), footer.varint())
            var index: [(key: Data, offset: Int, size: Int)] = []
            try Self.forEach(in: block) { key, value in
                var r = ByteReader(value)
                index.append((key.dropLast(8), try r.varint(), try r.varint()))
                return true
            }
            self.index = index
        }

        static func readBlock(_ file: Data, _ offset: Int, _ size: Int) throws -> Data {
            guard offset >= 0, size >= 0, offset <= file.count, size < file.count - offset else {
                throw WorldError("Part of this world is damaged.")
            }
            let content = file[offset..<offset + size]
            switch file[offset + size] {
            case 0: return Data(content)
            case 2: return try inflate(content, windowBits: 15)
            case 4: return try inflate(content, windowBits: -15)
            default: throw WorldError("This world uses a type of compression the app can't read.")
            }
        }

        /// Calls `body` with each internal key and value until it returns false.
        static func forEach(in block: Data, _ body: (Data, Data) throws -> Bool) throws {
            guard block.count >= 4 else { throw WorldError("Part of this world is damaged.") }
            var tail = ByteReader(block.suffix(4))
            let restarts = Int(try tail.integer(UInt32.self))
            guard restarts <= (block.count - 4) / 4 else { throw WorldError("Part of this world is damaged.") }
            var r = ByteReader(block.dropLast(4 + 4 * restarts))
            var key = Data()
            while !r.isAtEnd {
                let shared = try r.varint(), unshared = try r.varint(), length = try r.varint()
                guard shared <= key.count else { throw WorldError("Part of this world is damaged.") }
                key = key.prefix(shared) + (try r.bytes(unshared))
                guard key.count >= 8 || unshared == 0 else { throw WorldError("Part of this world is damaged.") }
                if try !body(key, r.bytes(length)) { return }
            }
        }
    }

    private var tables: [Table] = []
    private var recent: [Data: Entry] = [:]
    private var recentKeys: [Data] = []
    private let cache = NSCache<NSString, NSData>()

    init(folder: URL) throws {
        cache.totalCostLimit = 48 << 20
        let current = String(decoding: try Data(contentsOf: folder.appending(path: "CURRENT")), as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard current.hasPrefix("MANIFEST-"), !current.contains("/") else { throw WorldError("This world is damaged.") }

        var live: [Int: (smallest: Data, largest: Data)] = [:]
        var logNumber = 0, previousLog = 0
        try Self.records(in: Data(contentsOf: folder.appending(path: current))) { record in
            var r = ByteReader(record)
            while !r.isAtEnd {
                switch try r.varint() {
                case 1: _ = try r.slice()
                case 2: logNumber = try r.varint()
                case 3, 4: _ = try r.varint()
                case 5: _ = try r.varint(); _ = try r.slice()
                case 6: _ = try r.varint(); live[try r.varint()] = nil
                case 7:
                    _ = try r.varint()
                    let number = try r.varint()
                    _ = try r.varint()
                    live[number] = (try r.slice().dropLast(8), try r.slice().dropLast(8))
                case 9: previousLog = try r.varint()
                default: throw WorldError("This world is damaged.")
                }
            }
        }
        for (number, range) in live {
            let name = String(format: "%06d", number)
            let url = ["ldb", "sst"].map { folder.appending(path: "\(name).\($0)") }.first { FileManager.default.fileExists(atPath: $0.path) }
            guard let url else { throw WorldError("This world is missing files. Try exporting it again.") }
            tables.append(try Table(number: number, smallest: range.smallest, largest: range.largest, url: url))
        }

        let logs = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "log" }
            .compactMap { url in Int(url.deletingPathExtension().lastPathComponent).map { ($0, url) } }
            .filter { $0.0 >= logNumber || $0.0 == previousLog && previousLog > 0 }
            .sorted { $0.0 < $1.0 }
        for (_, url) in logs {
            try Self.records(in: Data(contentsOf: url)) { record in
                var r = ByteReader(record)
                var sequence = try r.integer(UInt64.self)
                for _ in 0..<(try r.integer(UInt32.self)) {
                    let isValue = try r.integer(UInt8.self) == 1
                    let key = Data(try r.slice())
                    recent[key] = Entry(sequence: sequence, value: isValue ? Data(try r.slice()) : nil)
                    sequence += 1
                }
            }
        }
        recentKeys = recent.keys.sorted { $0.lexicographicallyPrecedes($1) }
    }

    /// Splits a log or manifest into records. A record cut off at the end was never finished, so it is ignored.
    private static func records(in file: Data, _ body: (Data) throws -> Void) throws {
        var r = ByteReader(file)
        var partial = Data()
        while r.end - r.offset >= 7 {
            let left = 32768 - (r.offset - file.startIndex) % 32768
            if left < 7 {
                _ = try r.bytes(left)
                continue
            }
            _ = try r.integer(UInt32.self)
            let length = Int(try r.integer(UInt16.self))
            let type = try r.integer(UInt8.self)
            if type == 0 && length == 0 { return } // preallocated space
            guard let part = try? r.bytes(length) else { return }
            switch type {
            case 1: try body(part)
            case 2: partial = Data(part)
            case 3: partial.append(part)
            case 4: partial.append(part); try body(partial)
            default: throw WorldError("This world is damaged.")
            }
        }
    }

    /// Every current entry whose key starts with `prefix`.
    func entries(prefix: Data) throws -> [Data: Data] {
        var found: [Data: Entry] = [:]
        func add(_ key: Data, _ entry: Entry) {
            if let old = found[key], old.sequence > entry.sequence { return }
            found[key] = entry
        }
        for table in tables where !table.largest.lexicographicallyPrecedes(prefix)
            && (table.smallest.starts(with: prefix) || table.smallest.lexicographicallyPrecedes(prefix)) {
            var i = Self.firstIndex(table.index.count) { !table.index[$0].key.lexicographicallyPrecedes(prefix) }
            var isInside = true
            while isInside, i < table.index.count {
                try Table.forEach(in: block(table, i)) { internalKey, value in
                    let key = internalKey.dropLast(8)
                    guard key.starts(with: prefix) else {
                        isInside = key.lexicographicallyPrecedes(prefix)
                        return isInside
                    }
                    var tail = ByteReader(internalKey.suffix(8))
                    let tag = try tail.integer(UInt64.self)
                    add(Data(key), Entry(sequence: tag >> 8, value: tag & 255 == 1 ? value : nil))
                    return true
                }
                i += 1
            }
        }
        var i = Self.firstIndex(recentKeys.count) { !recentKeys[$0].lexicographicallyPrecedes(prefix) }
        while i < recentKeys.count, recentKeys[i].starts(with: prefix) {
            if let entry = recent[recentKeys[i]] { add(recentKeys[i], entry) }
            i += 1
        }
        return found.compactMapValues(\.value)
    }

    /// Goes through every entry on several threads, in groups: its key, when it was written, and its size (0 if it was deleted).
    func scan(_ body: @Sendable ([(key: Data, sequence: UInt64, size: Int)]) throws -> Void) throws {
        let blocks = tables.flatMap { table in table.index.indices.map { (table, $0) } }
        let failure = Failure()
        DispatchQueue.concurrentPerform(iterations: blocks.count) { i in
            if failure.error != nil { return }
            autoreleasepool {
                do {
                    let (table, n) = blocks[i]
                    var found: [(Data, UInt64, Int)] = []
                    // Not kept, or this would push out everything that is in use.
                    try Table.forEach(in: Table.readBlock(table.file, table.index[n].offset, table.index[n].size)) { key, value in
                        var tail = ByteReader(key.suffix(8))
                        let tag = try tail.integer(UInt64.self)
                        found.append((key.dropLast(8), tag >> 8, tag & 255 == 1 ? value.count : 0))
                        return true
                    }
                    try body(found)
                } catch { failure.error = error }
            }
        }
        if let error = failure.error { throw error }
        try body(recent.map { ($0.key, $0.value.sequence, $0.value.value?.count ?? 0) })
    }

    private final class Failure: @unchecked Sendable {
        private let lock = NSLock()
        private var first: (any Error)?
        var error: (any Error)? { get { lock.withLock { first } } set { lock.withLock { first = first ?? newValue } } }
    }

    func value(_ key: String) throws -> Data? { try entries(prefix: Data(key.utf8))[Data(key.utf8)] }

    private func block(_ table: Table, _ i: Int) throws -> Data {
        let id = "\(table.number)/\(i)" as NSString
        if let hit = cache.object(forKey: id) { return hit as Data }
        let data = try Table.readBlock(table.file, table.index[i].offset, table.index[i].size)
        cache.setObject(data as NSData, forKey: id, cost: data.count)
        return data
    }

    /// Binary search for the first index where `test` holds.
    private static func firstIndex(_ count: Int, where test: (Int) -> Bool) -> Int {
        var low = 0, high = count
        while low < high {
            let middle = (low + high) / 2
            if test(middle) { high = middle } else { low = middle + 1 }
        }
        return low
    }
}
