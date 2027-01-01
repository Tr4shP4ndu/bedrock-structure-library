import Foundation

/// Minecraft's data format, little-endian as Bedrock stores it. Compounds keep their order.
public indirect enum NBT: Hashable, Sendable {
    case byte(Int8), short(Int16), int(Int32), long(Int64), float(Float), double(Double)
    case byteArray(Data), string(String), list(type: UInt8, [NBT]), compound([Field]), intArray([Int32]), longArray([Int64])

    public struct Field: Hashable, Sendable {
        public var name: String
        public var value: NBT
        public init(_ name: String, _ value: NBT) { self.name = name; self.value = value }
    }

    public subscript(name: String) -> NBT? {
        guard case .compound(let fields) = self else { return nil }
        return fields.first { $0.name == name }?.value
    }

    public var fields: [Field] { if case .compound(let fields) = self { fields } else { [] } }
    public var items: [NBT] { if case .list(_, let items) = self { items } else { [] } }
    public var string: String? { if case .string(let text) = self { text } else { nil } }
    public var number: Double? {
        switch self {
        case .byte(let n): Double(n)
        case .short(let n): Double(n)
        case .int(let n): Double(n)
        case .long(let n): Double(n)
        case .float(let n): Double(n)
        case .double(let n): n
        default: nil
        }
    }
    /// A whole number that fits, or nil for missing, broken or out-of-range values.
    public var integer: Int? { number.flatMap { Int(exactly: $0.rounded(.down)) } }

    var type: UInt8 {
        switch self {
        case .byte: 1
        case .short: 2
        case .int: 3
        case .long: 4
        case .float: 5
        case .double: 6
        case .byteArray: 7
        case .string: 8
        case .list: 9
        case .compound: 10
        case .intArray: 11
        case .longArray: 12
        }
    }

    public static func read(_ data: Data) throws -> NBT {
        var reader = ByteReader(data)
        return try read(&reader)
    }

    /// Reads one named root tag, dropping its name.
    static func read(_ r: inout ByteReader) throws -> NBT {
        let type = try r.integer(UInt8.self)
        _ = try text(&r)
        return try value(type, &r, depth: 0)
    }

    private static func text(_ r: inout ByteReader) throws -> String {
        String(decoding: try r.bytes(Int(r.integer(UInt16.self))), as: UTF8.self)
    }

    private static func count(_ r: inout ByteReader) throws -> Int {
        let n = Int(try r.integer(Int32.self))
        guard n >= 0, n <= r.end - r.offset else { throw WorldError("The file is damaged or incomplete.") }
        return n
    }

    private static func value(_ type: UInt8, _ r: inout ByteReader, depth: Int) throws -> NBT {
        guard depth < 128 else { throw WorldError("The file is damaged or incomplete.") }
        switch type {
        case 1: return .byte(try r.integer())
        case 2: return .short(try r.integer())
        case 3: return .int(try r.integer())
        case 4: return .long(try r.integer())
        case 5: return .float(Float(bitPattern: try r.integer()))
        case 6: return .double(Double(bitPattern: try r.integer()))
        case 7: return .byteArray(try r.bytes(count(&r)))
        case 8: return .string(try text(&r))
        case 9:
            let itemType = try r.integer(UInt8.self)
            let n = Int(try r.integer(Int32.self))
            if n <= 0 { return .list(type: itemType, []) }
            guard itemType != 0, n <= r.end - r.offset else { throw WorldError("The file is damaged or incomplete.") }
            return .list(type: itemType, try (0..<n).map { _ in try value(itemType, &r, depth: depth + 1) })
        case 10:
            var fields: [Field] = []
            while true {
                let type = try r.integer(UInt8.self)
                if type == 0 { return .compound(fields) }
                let name = try text(&r)
                fields.append(Field(name, try value(type, &r, depth: depth + 1)))
            }
        case 11: return .intArray(try (0..<count(&r)).map { _ in try r.integer() })
        case 12: return .longArray(try (0..<count(&r)).map { _ in try r.integer() })
        default: throw WorldError("The file is damaged or incomplete.")
        }
    }

    /// This tag as a complete file or record, with an empty root name.
    public func encoded() -> Data {
        var data = Data([type, 0, 0])
        write(&data)
        return data
    }

    private static func write(_ text: String, _ data: inout Data) {
        let bytes = Data(text.utf8.prefix(Int(UInt16.max)))
        data.append(little: UInt16(bytes.count))
        data.append(bytes)
    }

    private func write(_ d: inout Data) {
        switch self {
        case .byte(let n): d.append(little: n)
        case .short(let n): d.append(little: n)
        case .int(let n): d.append(little: n)
        case .long(let n): d.append(little: n)
        case .float(let n): d.append(little: n.bitPattern)
        case .double(let n): d.append(little: n.bitPattern)
        case .byteArray(let bytes): d.append(little: Int32(bytes.count)); d.append(bytes)
        case .string(let text): Self.write(text, &d)
        case .list(let type, let items):
            d.append(type)
            d.append(little: Int32(items.count))
            for item in items { item.write(&d) }
        case .compound(let fields):
            for field in fields {
                d.append(field.value.type)
                Self.write(field.name, &d)
                field.value.write(&d)
            }
            d.append(0)
        case .intArray(let items): d.append(little: Int32(items.count)); for n in items { d.append(little: n) }
        case .longArray(let items): d.append(little: Int32(items.count)); for n in items { d.append(little: n) }
        }
    }
}
