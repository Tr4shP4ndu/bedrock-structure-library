import Foundation

/// Unpacks only what is needed from a `.mcworld` file: the database, `level.dat` and the world's name.
func unpackWorld(_ archive: URL, into folder: URL) throws {
    let zip = try Data(contentsOf: archive, options: .alwaysMapped)
    let entries = try zipEntries(zip)
    guard let current = entries.first(where: { $0.name == "db/CURRENT" || $0.name.hasSuffix("/db/CURRENT") }) else {
        throw WorldError("This doesn't look like a Minecraft Bedrock world.")
    }
    let root = String(current.name.dropLast("db/CURRENT".count))
    let db = folder.appending(path: "db")
    try FileManager.default.createDirectory(at: db, withIntermediateDirectories: true)
    for entry in entries where entry.name.hasPrefix(root) {
        let path = entry.name.dropFirst(root.count)
        let target: URL
        if path == "level.dat" || path == "levelname.txt" {
            target = folder.appending(path: String(path))
        } else if path.hasPrefix("db/"), case let file = path.dropFirst(3), !file.isEmpty, !file.contains("/"), file != ".." {
            target = db.appending(path: String(file))
        } else {
            continue
        }
        try extract(entry, from: zip, to: target)
    }
}

private struct ZipEntry {
    let name: String
    let method: UInt16
    var compressedSize: Int
    var header: Int
}

private func zipEntries(_ zip: Data) throws -> [ZipEntry] {
    let notZip = WorldError("This file isn't a .mcworld file, or it's damaged.")
    // The directory's position is in a record at the end, which a comment may follow.
    let tail = zip.suffix(65_557)
    guard let end = tail.range(of: Data([0x50, 0x4b, 5, 6]), options: .backwards)?.lowerBound else { throw notZip }
    var r = ByteReader(zip)
    r.offset = end + 10
    var count = Int(try r.integer(UInt16.self))
    _ = try r.integer(UInt32.self)
    var directory = Int(try r.integer(UInt32.self))
    if directory == 0xffff_ffff || count == 0xffff, end >= 20 { // zip64, for very large worlds
        r.offset = end - 20
        guard try r.integer(UInt32.self) == 0x0706_4b50 else { throw notZip }
        _ = try r.integer(UInt32.self)
        r.offset = try position(r.integer(), in: zip) + 32
        count = try position(r.integer(), in: zip)
        _ = try r.integer(UInt64.self)
        directory = try position(r.integer(), in: zip)
    }
    r.offset = try position(UInt64(directory), in: zip)
    var entries: [ZipEntry] = []
    for _ in 0..<count {
        guard try r.integer(UInt32.self) == 0x0201_4b50 else { throw notZip }
        _ = try r.bytes(6)
        let method = try r.integer(UInt16.self)
        _ = try r.bytes(8)
        var compressed = UInt64(try r.integer(UInt32.self))
        let size = try r.integer(UInt32.self)
        let nameLength = Int(try r.integer(UInt16.self))
        let extraLength = Int(try r.integer(UInt16.self))
        let commentLength = Int(try r.integer(UInt16.self))
        _ = try r.bytes(8)
        var header = UInt64(try r.integer(UInt32.self))
        let name = String(decoding: try r.bytes(nameLength), as: UTF8.self)
        var extra = ByteReader(try r.bytes(extraLength))
        while extra.end - extra.offset >= 4 {
            let id = try extra.integer(UInt16.self)
            var field = ByteReader(try extra.bytes(Int(extra.integer(UInt16.self))))
            guard id == 1 else { continue }
            if size == .max { _ = try field.integer(UInt64.self) }
            if compressed == 0xffff_ffff { compressed = try field.integer() }
            if header == 0xffff_ffff { header = try field.integer() }
        }
        _ = try r.bytes(commentLength)
        entries.append(ZipEntry(name: name.replacingOccurrences(of: "\\", with: "/"), method: method,
                                compressedSize: try position(compressed, in: zip), header: try position(header, in: zip)))
    }
    return entries
}

private func position(_ value: UInt64, in zip: Data) throws -> Int {
    guard value <= UInt64(zip.count) else { throw WorldError("This file isn't a .mcworld file, or it's damaged.") }
    return Int(value)
}

private func extract(_ entry: ZipEntry, from zip: Data, to target: URL) throws {
    var r = ByteReader(zip)
    r.offset = entry.header + 26
    let nameLength = Int(try r.integer(UInt16.self)), extraLength = Int(try r.integer(UInt16.self))
    _ = try r.bytes(nameLength + extraLength)
    let content = try r.bytes(entry.compressedSize)
    guard FileManager.default.createFile(atPath: target.path, contents: nil) else { throw WorldError("Could not save the world. Is storage full?") }
    let file = try FileHandle(forWritingTo: target)
    defer { try? file.close() }
    switch entry.method {
    case 0: try file.write(contentsOf: content)
    case 8: try inflate(content, windowBits: -15) { try file.write(contentsOf: $0) }
    default: throw WorldError("This world uses a type of compression the app can't read.")
    }
}
