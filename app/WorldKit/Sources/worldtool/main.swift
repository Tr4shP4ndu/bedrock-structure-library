// Development helper: worldtool <file.mcworld> [out.mcstructure x1 y1 z1 x2 y2 z2]
import Foundation
import WorldKit

let args = CommandLine.arguments
let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
defer { try? FileManager.default.removeItem(at: folder) }
let clock = ContinuousClock()
var world: World!
let opening = try clock.measure { world = try World.open(archive: URL(filePath: args[1]), unpackingInto: folder) }
print("\(world.name) start \(world.start) opened in \(opening)")
var counts: [String: Int] = [:], chunks = 0, errors: [String: Int] = [:]
let mapping = clock.measure {
    for x in -24..<24 {
        for z in -24..<24 {
            do {
                guard let s = try world.surface(ChunkPosition(x: world.start.x >> 4 + x, z: world.start.z >> 4 + z), world.start.dimension) else { continue }
                chunks += 1
                for name in s.names { counts[name ?? "-", default: 0] += 1 }
            } catch { errors[error.localizedDescription, default: 0] += 1 }
        }
    }
}
print("\(chunks) of 2304 chunks in \(mapping)", errors, counts.sorted { $0.value > $1.value }.prefix(8).map { "\($0.key) \($0.value)" })
if args.count == 9 {
    let n = args[3...].map { Int($0)! }
    let s = try Structure(world: world, dimension: world.start.dimension, region: Region(Vec(n[0], n[1], n[2]), Vec(n[3], n[4], n[5])))
    try s.encoded().write(to: URL(filePath: args[2]))
    print("structure", s.region.size, s.blockCount)
}
