import simd
import Foundation
import Testing
@testable import WorldKit

private let library = URL(filePath: #filePath).appending(path: "../../../../../structures").standardizedFileURL

@Test func readsAndRewritesTheSampleHut() throws {
    let hut = try Structure(file: Data(contentsOf: library.appending(path: "starter-hut.mcstructure")))
    #expect(hut.region.size == Vec(7, 6, 7))
    #expect(hut.blockCount == 190)
    let copy = try Structure(file: hut.encoded())
    #expect(copy.blockCount == 190)
    #expect(copy.blocks.map { copy.palette[Int($0)] } == hut.blocks.map { hut.palette[Int($0)] })
}

@Test func drawsOnlyVisibleFaces() throws {
    let hut = try Structure(file: Data(contentsOf: library.appending(path: "starter-hut.mcstructure")))
    let mesh = Mesh.build(hut) { _ in [1, 1, 1] }
    #expect(mesh.solid.indices.count / 6 < 190 * 6)
    #expect(mesh.solid.positions.allSatisfy { $0.min() >= 0 && $0.max() <= 7 })
    #expect(mesh.solid.indices.allSatisfy { Int($0) < mesh.solid.positions.count })
}

@Test func modelsHideCoveredFacesAndKeepDirections() throws {
    // A whole cube whose east face (toward negative x in the model) is the only one with a hole.
    func face(_ kind: Float, _ normal: [Float], _ corners: [[Float]]) -> [Float] { [kind] + normal + corners.flatMap { $0 + [0, 0] } }
    let cube = face(1, [-1, 0, 0], [[0, 0, 0], [0, 16, 0], [0, 16, 16], [0, 0, 16]])
        + face(0, [1, 0, 0], [[16, 0, 0], [16, 16, 0], [16, 16, 16], [16, 0, 16]])
    let models = BlockModels(numbers: [cube])
    #expect(models.models[0].faces.map(\.side) == [0, 1])
    #expect(models.models[0].covers == [false, true, false, false, false, false])
    let hut = try Structure(file: Data(contentsOf: library.appending(path: "starter-hut.mcstructure")))
    let kind = hut.variants().kinds[0]
    let mesh = Mesh.build(Vec(2, 1, 1), VariantMap(kinds: [kind], blocks: [1, 1], liquids: [0, 0]), models, ids: [0])
    // The first cube's east face is behind the second one's solid west face; the reverse has a hole in front, so it stays.
    #expect(mesh.solid.indices.count == 3 * 6)
    let row = try Structure(file: Structure.row(of: hut.variants().kinds))
    #expect(row.region.size == Vec(hut.variants().kinds.count, 1, 1))
    #expect(row.blocks.map { row.palette[Int($0)] } == hut.variants().kinds.map(\.state))
}

@Test func packVersionsRiseAndStaySmall() {
    let start = Date(timeIntervalSince1970: 1_767_225_600)
    var last = [1, 0, 65_535]
    for seconds in [0, 2, 86_398, 86_400, 31_422_140, 31_536_000 * 50] {
        let version = packVersion(at: start + Double(seconds))
        #expect(last.lexicographicallyPrecedes(version))
        #expect(version.allSatisfy { (0..<65_536).contains($0) })
        last = version
    }
}

@Test func showsChosenLayers() throws {
    let hut = try Structure(file: Data(contentsOf: library.appending(path: "starter-hut.mcstructure")))
    let counts = (0..<6).map { hut.showing(layers: $0...$0).blockCount }
    #expect(counts[0] == 49) // the floor
    #expect(counts.reduce(0, +) == 190)
    #expect(hut.showing(layers: 0...5).blocks == hut.blocks)
}

@Test func movesSidesWithinLimits() {
    let limits = BoxLimits(size: Vec(256, 384, 256), volume: 1 << 23, heights: -64...319)
    let box = Region(Vec(0, 0, 0), Vec(9, 9, 9))
    #expect(box.moving(.top, by: 5, limits: limits) == Region(Vec(0, 0, 0), Vec(9, 14, 9)))
    #expect(box.moving(.west, by: 3, limits: limits) == Region(Vec(-3, 0, 0), Vec(9, 9, 9)))
    #expect(box.moving(.north, by: -4, limits: limits) == Region(Vec(0, 0, 4), Vec(9, 9, 9)))
    #expect(box.moving(.bottom, by: 999, limits: limits).min.y == -64)
    #expect(box.moving(.top, by: 999, limits: limits).max.y == 319)
    #expect(box.moving(.east, by: 999, limits: limits).size.x == 256)
    for side in Side.allCases { // at least one block is left, on the opposite side
        let thin = box.moving(side, by: -999, limits: limits)
        #expect([thin.size.x, thin.size.y, thin.size.z][side.axis] == 1)
        #expect([thin.min.x, thin.min.y, thin.min.z][side.axis] == (side.isMax ? 0 : 9))
    }
    let wide = Region(Vec(0, 0, 0), Vec(255, 9, 255)).moving(.top, by: 999, limits: limits)
    #expect(wide.size.y == 128) // the volume limit
}

@Test func dragsFollowTheFinger() {
    let eye = SIMD3<Float>(3, 4, 20), handle = SIMD3<Float>(1, 2, 0)
    for side in Side.allCases where side.axis != 2 {
        let finger = handle + side.outward * 5
        let found = distance(along: side.outward, from: handle, closestTo: (eye, simd_normalize(finger - eye)))
        #expect(abs((found ?? 0) - 5) < 0.01)
    }
    #expect(distance(along: [0, 0, 1], from: handle, closestTo: (eye, [0, 0, -1])) == nil)
    #expect(distance(along: [0, 1, 0], from: handle, closestTo: (eye, [0, 0, 1])) == nil)
}

@Test func seesTheWholeBox() {
    // Straight on: the near face, 2 blocks closer than the middle, must fit.
    let d = viewingDistance(size: [10, 6, 4], right: [1, 0, 0], up: [0, 1, 0], front: [0, 0, -1], tangents: [0.5, 1])
    #expect(abs(d - 12) < 0.001)
}

@Test func describesStacks() {
    #expect(stackText(128, stack: 64) == "2 × 64 = 128")
    #expect(stackText(133, stack: 64) == "2 × 64 + 5 = 133")
    #expect(stackText(63, stack: 64) == "63")
    #expect(stackText(20, stack: stackSize(of: "oak_sign")) == "1 × 16 + 4 = 20")
    #expect(stackText(3, stack: stackSize(of: "red_bed")) == "3")
}

@Test func damagedFilesThrowInsteadOfCrashing() throws {
    let good = try Data(contentsOf: library.appending(path: "starter-hut.mcstructure"))
    for length in stride(from: 0, to: good.count - 1, by: 97) {
        #expect(throws: (any Error).self) { try Structure(file: good.prefix(length)) }
    }
    for i in stride(from: 0, to: good.count, by: 53) {
        var bad = good
        bad[i] ^= 0xff
        _ = try? Structure(file: bad)
    }
}

/// Set TEST_WORLDS to a folder of .mcworld files to try real ones.
@Test(.enabled(if: ProcessInfo.processInfo.environment["TEST_WORLDS"] != nil))
func realWorlds() throws {
    let folder = URL(filePath: ProcessInfo.processInfo.environment["TEST_WORLDS"]!)
    for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) where file.pathExtension == "mcworld" {
        let temp = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: temp) }
        let world = try World.open(archive: file, unpackingInto: temp)
        let (x, z, dimension) = world.start
        let chunk = ChunkPosition(x: x >> 4, z: z >> 4)
        let surface = try #require(try world.surface(chunk, dimension), "\(file.lastPathComponent)")
        let top = surface.heights.max()!
        let region = Region(Vec(chunk.x * 16, top - 20, chunk.z * 16), Vec(chunk.x * 16 + 15, top, chunk.z * 16 + 15))
        let s = try Structure(world: world, dimension: dimension, region: region)
        // The highest blocks on the map are the highest ones in the structure.
        for i in 0..<256 where surface.heights[i] > top - 20 {
            let id = s.blocks[s.index(region.min.x + i % 16, surface.heights[i], region.min.z + i / 16)]
            #expect(s.palette[Int(id)].name == surface.names[i])
        }
        #expect(try Structure(file: s.encoded()).blockCount == s.blockCount)

        // Contents survive saving, and can be removed.
        let copy = try Structure(file: s.encoded())
        #expect(copy.containers() == s.containers())
        let itemsLeft = s.withoutContents().containers().reduce(0) { $0 + $1.items.count }
        #expect(itemsLeft == 0)
        #expect(s.withoutContents().containers().count == s.containers().count)
        if file.lastPathComponent == "b2j-test.mcworld" {
            let whole = try Structure(world: world, dimension: .overworld, region: Region(Vec(0, -64, 0), Vec(63, -20, 63)))
            let barrel = try #require(whole.container(at: Vec(7, 3, 54)))
            #expect(barrel.block == "barrel" && barrel.items.map(\.id) == ["name_tag"] && barrel.items[0].count == 63 && barrel.items[0].customName == "a")
            #expect(whole.containers().contains { $0.block == "hopper" && $0.items.first?.id == "stone_bricks" })
        }

        var damaged = try Data(contentsOf: file)
        for i in stride(from: 1000, to: damaged.count, by: 5003) { damaged[i] ^= 0x55 }
        let bad = temp.appending(path: "bad.mcworld")
        try damaged.write(to: bad)
        if let world = try? World.open(archive: bad, unpackingInto: temp.appending(path: "bad")) { _ = try? world.surface(chunk, dimension) }
    }
}

/// A structure from blocks in the order files use: z fastest, then y, then x.
private func build(_ size: Vec, _ blocks: [(String, [NBT.Field])], entities: [Int: NBT] = [:]) throws -> Structure {
    func ints(_ values: [Int]) -> NBT { .list(type: 3, values.map { .int(Int32($0)) }) }
    let palette = blocks.map { NBT.compound([.init("name", .string("minecraft:" + $0.0)), .init("states", .compound($0.1)), .init("version", .int(18_168_865))]) }
    return try Structure(file: NBT.compound([
        .init("format_version", .int(1)), .init("size", ints([size.x, size.y, size.z])),
        .init("structure", .compound([
            .init("block_indices", .list(type: 9, [ints(Array(blocks.indices)), ints(blocks.map { _ in -1 })])), .init("entities", .list(type: 10, [])),
            .init("palette", .compound([.init("default", .compound([
                .init("block_palette", .list(type: 10, palette)),
                .init("block_position_data", .compound(entities.sorted { $0.key < $1.key }.map { .init(String($0.key), .compound([.init("block_entity_data", $0.value)])) })),
            ]))])),
        ])),
        .init("structure_world_origin", ints([0, 0, 0])),
    ]).encoded())
}

@Test func blocksKnowWhatIsAroundThem() throws {
    // From west to east: dust, dust, stone with dust on top.
    let dust = ("redstone_wire", [NBT.Field("redstone_signal", .int(0))]), air = ("air", [NBT.Field]())
    let map = try build(Vec(3, 2, 1), [dust, air, dust, air, ("stone", []), dust]).variants()
    #expect(map.kinds.count == 4) // dust in three places, and stone
    let middle = map.kinds[Int(map.blocks[2]) - 1]
    #expect(middle.near.map(\.at) == [Vec(1, 0, 0), Vec(1, 1, 0), Vec(-1, 0, 0)])
    let (data, near) = Structure.rowWithNeighbors(of: map.kinds)
    let row = try Structure(file: data)
    #expect(row.region.size == Vec(6, 1, 1)) // the kinds, then dust and stone once each
    for (kind, list) in zip(map.kinds, near) { #expect(list.map { row.palette[Int(row.blocks[$0[3]])] } == kind.near.map(\.state)) }
}

@Test func bedsKeepTheirColor() throws {
    let map = try build(Vec(1, 1, 1), [("bed", [])], entities: [0: .compound([.init("id", .string("Bed")), .init("color", .byte(11))])]).variants()
    #expect(map.kinds[0].state.nbt["states"]?["slib_color"]?.string == "blue")
}

@Test func listsWhatToPutIntoContainers() throws {
    func item(_ name: String, _ count: Int8, _ slot: Int8, _ extra: [NBT.Field] = []) -> NBT {
        .compound([.init("Name", .string(name)), .init("Count", .byte(count)), .init("Slot", .byte(slot)), .init("Damage", .short(0))] + extra)
    }
    let named = NBT.Field("tag", .compound([.init("display", .compound([.init("Name", .string("Filter"))]))]))
    let enchanted = NBT.Field("tag", .compound([.init("ench", .list(type: 10, []))]))
    let chest = NBT.compound([.init("id", .string("Chest")), .init("Items", .list(type: 10, [
        item("minecraft:stone", 41, 1, [named]), item("minecraft:dirt", 3, 0), item("minecraft:diamond_sword", 1, 2, [enchanted]),
    ]))])
    let shop = try build(Vec(1, 1, 2), [("stone", []), ("chest", [])], entities: [1: chest])
    let text = String(decoding: try JSONEncoder().encode(shop.stock()), as: UTF8.self)
    #expect(text.replacingOccurrences(of: "\\/", with: "/") == #"[[0,0,1,[[0,"minecraft:dirt",3],[1,"minecraft:stone",41,"Filter"]],1]]"#)
    #expect(shop.withoutContents().stock().isEmpty)
}

/// Set TEST_WORLD_FOLDER to an unpacked world to try its terrain.
@Test(.enabled(if: ProcessInfo.processInfo.environment["TEST_WORLD_FOLDER"] != nil))
func terrainMatchesTheMap() throws {
    let world = try World(folder: URL(filePath: ProcessInfo.processInfo.environment["TEST_WORLD_FOLDER"]!))
    let (x, z, dimension) = world.start, terrain = Terrain(world: world, dimension: dimension) { _ in [0.5, 0.5, 0.5] }
    var tiles = 0, quads = 0, slowest = 0.0, detail = 0.0, detailQuads = 0, kinds: Set<BlockVariant> = []
    // Six sides as made by the engine, which runs toward negative x.
    let cubeNumbers: [Float] = (0..<6).flatMap { side -> [Float] in
        let axis = side / 2, edge: Float = side % 2 == 0 ? 16 : 0
        var normal: [Float] = [0, 0, 0]
        normal[axis] = edge == 0 ? -1 : 1
        return [0] + normal + [[0, 0], [16, 0], [16, 16], [0, 16]].flatMap { (c: [Float]) -> [Float] in var p = c; p.insert(edge, at: axis); return p + [0, 0] }
    }
    let begin = Date.now
    for tz in z >> 5 - 6 ... z >> 5 + 6 {
        for tx in x >> 5 - 6 ... x >> 5 + 6 {
            let start = Date.now
            guard let tile = terrain.tile(TerrainKey(x: tx, z: tz)) else { continue }
            slowest = max(slowest, Date.now.timeIntervalSince(start))
            tiles += 1
            quads += (tile.solid.indices.count + tile.clear.indices.count) / 6
            for part in [tile.solid, tile.clear] {
                #expect(part.indices.allSatisfy { Int($0) < part.vertices.count })
                #expect(part.vertices.allSatisfy { (0...32).contains($0.x) && (0...32).contains($0.z) })
            }
            let before = Date.now, blocks = try #require(terrain.blocks(TerrainKey(x: tx, z: tz)))
            #expect(!blocks.kinds.contains { $0.state.isAir })
            kinds.formUnion(blocks.kinds)
            // A whole cube for every kind: no fewer faces than can be seen from above.
            let cube = BlockModels(numbers: [cubeNumbers]), drawn = blocks.drawn(cube, ids: blocks.kinds.map { _ in 0 })
            detail += Date.now.timeIntervalSince(before)
            detailQuads += drawn.solid.indices.count / 6
            #expect(drawn.solid.indices.count / 6 >= tile.heights.count { $0 != .min })
            #expect(drawn.solid.uvs.count == drawn.solid.vertices.count)
            // Never above the map's highest block. Lower only where the map shows small plants.
            for c in 0..<4 {
                let chunk = ChunkPosition(x: tx * 2 + c % 2, z: tz * 2 + c / 2)
                guard let map = try world.surface(chunk, dimension, ceiling: dimension == .nether ? 100 : .max) else { continue }
                for i in 0..<256 where map.names[i] != nil {
                    let height = Int(tile.heights[(c / 2 * 16 + i / 16) * 32 + c % 2 * 16 + i % 16])
                    #expect(height <= map.heights[i] && height >= map.heights[i] - 2)
                }
            }
        }
    }
    print("TERRAIN", tiles, "tiles", quads / max(tiles, 1), "faces each", Date.now.timeIntervalSince(begin), "s with checks, slowest", slowest, "detail", detail / Double(max(tiles, 1)), "s and", detailQuads / max(tiles, 1), "faces each,", kinds.count, "kinds")
    #expect(tiles > 0)
}

@Test func groupsChunksIntoPlaces() {
    var index = WorldIndex()
    // Two builds close together, one far away in the other direction, and empty chunks everywhere between.
    for x in -40...40 { index.chunks[.overworld, default: [:]][ChunkPosition(x: x, z: 0)] = false }
    for chunk in [(10, 0), (11, 0), (13, 1), (-31, 0)] { index.chunks[.overworld]![ChunkPosition(x: chunk.0, z: chunk.1)] = true }
    let places = index.places(in: .overworld)
    #expect(places.map(\.chunks.count) == [3, 1])
    #expect(places[0].min == (160, 0) && places[0].max == (223, 31) && places[0].width == 64)
    #expect(places[0].center == ChunkPosition(x: 11, z: 0))
    #expect(places[1].min == (-496, 0) && places[1].center == ChunkPosition(x: -31, z: 0))
    #expect(places[1].closest(x: -488, z: 8).distance == 0)
    #expect(index.places(in: .nether).isEmpty)
}

@Test(.enabled(if: ProcessInfo.processInfo.environment["TEST_WORLD_FOLDER"] != nil))
func indexFindsTheSameChunksAsTheMap() throws {
    let world = try World(folder: URL(filePath: ProcessInfo.processInfo.environment["TEST_WORLD_FOLDER"]!)), start = Date.now
    let index = try world.index(), chunks = index.chunks[.overworld] ?? [:]
    print("INDEX", chunks.count, "chunks", chunks.values.count { $0 }, "with blocks,", index.places(in: .overworld).count, "places", Date.now.timeIntervalSince(start), "s")
    for z in -40..<40 {
        for x in -40..<40 {
            let chunk = ChunkPosition(x: x, z: z), surface = try world.surface(chunk, .overworld)
            #expect((surface != nil) == (chunks[chunk] != nil) || surface == nil)
            #expect((surface?.names.contains { $0 != nil } ?? false) == (chunks[chunk] ?? false))
        }
    }
}
