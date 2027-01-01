import Foundation
import zlib

public struct WorldError: LocalizedError, Equatable {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var errorDescription: String? { message }
}

/// Reads little-endian values, throwing instead of crashing when a file is cut short.
struct ByteReader {
    let data: Data
    var offset: Int
    let end: Int

    init(_ data: Data) {
        self.data = data
        offset = data.startIndex
        end = data.endIndex
    }

    var isAtEnd: Bool { offset >= end }

    mutating func bytes(_ count: Int) throws -> Data {
        guard count >= 0, count <= end - offset else { throw WorldError("The file is damaged or incomplete.") }
        defer { offset += count }
        return data[offset..<offset + count]
    }

    mutating func integer<T: FixedWidthInteger>(_: T.Type = T.self) throws -> T {
        let size = MemoryLayout<T>.size
        guard size <= end - offset else { throw WorldError("The file is damaged or incomplete.") }
        defer { offset += size }
        let start = offset - data.startIndex
        return T(littleEndian: data.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: start, as: T.self) })
    }

    mutating func varint() throws -> Int {
        var result: UInt64 = 0
        for shift in stride(from: UInt64(0), to: 63, by: 7) {
            let byte = try integer(UInt8.self)
            result |= UInt64(byte & 127) << shift
            if byte < 128 { return Int(result) }
        }
        throw WorldError("The file is damaged or incomplete.")
    }

    /// Bytes prefixed with their length, as LevelDB stores them.
    mutating func slice() throws -> Data { try bytes(varint()) }
}

extension Data {
    mutating func append<T: FixedWidthInteger>(little value: T) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }
}

/// Inflates data in chunks, so large files never have to fit in memory.
/// - Parameter windowBits: -15 for raw deflate, 15 for zlib.
func inflate(_ input: Data, windowBits: Int32, output: (Data) throws -> Void) throws {
    var stream = z_stream()
    guard inflateInit2_(&stream, windowBits, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
        throw WorldError("Could not start decompressing.")
    }
    defer { inflateEnd(&stream) }
    var buffer = [UInt8](repeating: 0, count: 1 << 17)
    var position = input.startIndex
    while true {
        let next = min(position + 1 << 20, input.endIndex)
        let part = [UInt8](input[position..<next])
        position = next
        var status = Z_OK
        try part.withUnsafeBufferPointer { source in
            stream.next_in = UnsafeMutablePointer(mutating: source.baseAddress)
            stream.avail_in = UInt32(source.count)
            repeat {
                let produced = buffer.withUnsafeMutableBufferPointer { target in
                    stream.next_out = target.baseAddress
                    stream.avail_out = UInt32(target.count)
                    status = zlib.inflate(&stream, Z_NO_FLUSH)
                    return target.count - Int(stream.avail_out)
                }
                guard status == Z_OK || status == Z_STREAM_END || status == Z_BUF_ERROR else {
                    throw WorldError("The file is damaged or incomplete.")
                }
                if produced > 0 { try output(Data(buffer[0..<produced])) }
            } while status == Z_OK && (stream.avail_in > 0 || stream.avail_out == 0)
        }
        if status == Z_STREAM_END { return }
        if position == input.endIndex { throw WorldError("The file is damaged or incomplete.") }
    }
}

func inflate(_ input: Data, windowBits: Int32) throws -> Data {
    var result = Data()
    try inflate(input, windowBits: windowBits) { result.append($0) }
    return result
}
