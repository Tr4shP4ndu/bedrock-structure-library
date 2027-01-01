import Foundation
import simd

/// One kind of block to draw. Fences, stairs, redstone and the like look different depending on what is around them.
public struct BlockVariant: Hashable, Sendable {
    /// A block on its own, such as one carried as an item.
    public init(_ state: BlockState) { self.init(state: state, near: []) }
    init(state: BlockState, near: [Neighbor]) { self.state = state; self.near = near }

    struct Neighbor: Hashable, Sendable { let at: Vec, state: BlockState }
    let state: BlockState
    let near: [Neighbor]
}

/// Which variant is where in a structure. 0 means nothing; other numbers are one more than the position in `kinds`.
public struct VariantMap: Sendable {
    public var kinds: [BlockVariant] = []
    public var blocks: [Int32] = []
    public var liquids: [Int32] = []
}

extension Structure {
    public func variants() -> VariantMap { variants(withNeighbors: true) }

    func variants(withNeighbors: Bool) -> VariantMap {
        var map = VariantMap()
        var ids: [BlockVariant: Int32] = [:]
        func id(_ variant: BlockVariant) -> Int32 {
            if let id = ids[variant] { return id }
            map.kinds.append(variant)
            ids[variant] = Int32(map.kinds.count)
            return Int32(map.kinds.count)
        }
        let isAir = palette.map(\.isAir), steps = palette.map { withNeighbors ? Near.steps(for: $0.name) : [] }
        // Comparing numbers is much faster than comparing blocks, and most blocks have been seen before.
        var known: [[Int32]: Int32] = [:]
        func plainID(_ state: Int32) -> Int32 {
            if state < 0 || isAir[Int(state)] { return 0 }
            if let id = known[[state]] { return id }
            let new = id(BlockVariant(palette[Int(state)]))
            known[[state]] = new
            return new
        }
        let size = region.size
        map.blocks = blocks.enumerated().map { i, state in
            guard state >= 0, !isAir[Int(state)] else { return 0 }
            // A bed's color is in its extra data.
            if palette[Int(state)].name == "minecraft:bed", let color = blockEntities[i]?["color"]?.integer, Near.colors.indices.contains(color) {
                return id(BlockVariant(palette[Int(state)].adding("slib_color", Near.colors[color])))
            }
            let steps = steps[Int(state)]
            if steps.isEmpty { return plainID(state) }
            let x = i / size.z / size.y, y = i / size.z % size.y, z = i % size.z
            let around = steps.map { step -> Int32 in
                let (x, y, z) = (x + step.x, y + step.y, z + step.z)
                guard x >= 0, y >= 0, z >= 0, x < size.x, y < size.y, z < size.z else { return -1 }
                let other = blocks[(x * size.y + y) * size.z + z]
                return other >= 0 && !isAir[Int(other)] ? other : -1
            }
            let key = [state] + around
            if let id = known[key] { return id }
            let near = zip(steps, around).filter { $1 >= 0 }.map { BlockVariant.Neighbor(at: $0, state: palette[Int($1)]) }
            let new = id(BlockVariant(state: palette[Int(state)], near: near))
            known[key] = new
            return new
        }
        map.liquids = liquids.map(plainID)
        return map
    }

    /// A structure file with one of each variant in a row, for the model maker.
    public static func row(of kinds: [BlockVariant]) -> Data { row(of: kinds.map(\.state)) }

    /// The same, followed by the blocks around them. `near` lists those of each kind, as x, y, z and the position in the row.
    public static func rowWithNeighbors(of kinds: [BlockVariant]) -> (data: Data, near: [[[Int]]]) {
        var states = kinds.map(\.state), places: [BlockState: Int] = [:]
        let near = kinds.map { kind in
            kind.near.map { other in
                let place = places[other.state] ?? states.count
                if place == states.count { states.append(other.state); places[other.state] = place }
                return [other.at.x, other.at.y, other.at.z, place]
            }
        }
        return (row(of: states), near)
    }

    private static func row(of states: [BlockState]) -> Data {
        func ints(_ values: [Int32]) -> NBT { .list(type: 3, values.map { .int($0) }) }
        let count = Int32(states.count)
        return NBT.compound([
            .init("format_version", .int(1)),
            .init("size", ints([count, 1, 1])),
            .init("structure", .compound([
                .init("block_indices", .list(type: 9, [ints(Array(0..<count)), ints(states.map { _ in -1 })])),
                .init("entities", .list(type: 10, [])),
                .init("palette", .compound([.init("default", .compound([
                    .init("block_palette", .list(type: 10, states.map(\.nbt))),
                    .init("block_position_data", .compound([])),
                ]))])),
            ])),
            .init("structure_world_origin", ints([0, 0, 0])),
        ]).encoded()
    }
}

/// Which blocks around a block change its shape. Keep this in step with `needsNear` in scripts/lib/shapes.mjs.
enum Near {
    static let colors = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "silver", "cyan", "purple", "blue", "brown", "green", "red", "black"]
    private static let beside = [Vec(0, 0, -1), Vec(1, 0, 0), Vec(0, 0, 1), Vec(-1, 0, 0)]
    private static let endings = ["fence", "_wall", "pane", "bars", "stairs", "torch", "button", "ladder", "_sign", "banner", "skull", "head", "frame", "lever", "tripwire_hook", "cocoa",
                                  "amethyst_cluster", "amethyst_bud"]

    static func steps(for name: String) -> [Vec] {
        if name.hasSuffix("redstone_wire") { return beside.flatMap { side in [-1, 0, 1].map { Vec(side.x, $0, side.z) } } + [Vec(0, 1, 0)] }
        if name.hasSuffix("_door") { return [Vec(0, -1, 0), Vec(0, 1, 0)] }
        return endings.contains(where: name.hasSuffix) ? beside : []
    }
}

/// Block shapes, with coordinates into one shared texture.
public struct BlockModels: Sendable {
    struct Face: Sendable {
        var corners: [SIMD3<Float>] = []
        var uvs: [SIMD2<Float>] = []
        var shade: Float = 1
        var isClear = false
        /// The side of the block this face lies on, if any.
        var side: Int?
    }
    struct Model: Sendable {
        var faces: [Face] = []
        /// Sides that completely hide whatever is behind them.
        var covers: [Bool] = Array(repeating: false, count: 6)
    }
    let models: [Model]

    /// - Parameter numbers: for each block, 24 numbers per face, as made by `models` in engine.mjs.
    public init(numbers: [[Float]]) {
        models = numbers.map { list in
            var model = Model()
            for start in stride(from: 0, to: list.count - 23, by: 24) {
                let n = list[start..<start + 24].map { $0 }
                var face = Face()
                face.isClear = n[0] == 2
                // The models run toward negative x.
                let normal = SIMD3(-n[1], n[2], n[3])
                face.shade = normal.y * normal.y * (normal.y > 0 ? 1 : 0.5) + normal.z * normal.z * 0.84 + normal.x * normal.x * 0.68
                for c in 0..<4 {
                    let p = 4 + c * 5
                    face.corners.append(SIMD3(1 - n[p] / 16, n[p + 1] / 16, n[p + 2] / 16))
                    face.uvs.append(SIMD2(n[p + 3], 1 - n[p + 4]))
                }
                for side in 0..<6 {
                    let axis = side / 2, edge: Float = side % 2 == 0 ? 1 : 0
                    guard face.corners.allSatisfy({ abs($0[axis] - edge) < 0.001 }) else { continue }
                    face.side = side
                    let isWhole = (0..<3).allSatisfy { a in
                        a == axis || face.corners.map { $0[a] }.min()! < 0.001 && face.corners.map { $0[a] }.max()! > 0.999
                    }
                    if isWhole && n[0] == 0 { model.covers[side] = true }
                }
                model.faces.append(face)
            }
            return model
        }
    }
}

extension Mesh {
    /// Draws a structure with real models. `ids` says which model belongs to each of the map's kinds.
    public static func build(_ size: Vec, _ map: VariantMap, _ models: BlockModels, ids: [Int]) -> (solid: Mesh, clear: Mesh) {
        var solid = Mesh(), clear = Mesh()
        let steps = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]
        func model(_ kind: Int32) -> BlockModels.Model? { kind == 0 ? nil : models.models[ids[Int(kind) - 1]] }
        let table = [nil] + map.kinds.indices.map { model(Int32($0 + 1)) }
        var i = 0
        for x in 0..<size.x {
            for y in 0..<size.y {
                for z in 0..<size.z {
                    defer { i += 1 }
                    let own = map.blocks[i], wet = map.liquids[i]
                    if own == 0 && wet == 0 { continue }
                    var neighbors = [(block: Int32, liquid: Int32)](repeating: (0, 0), count: 6)
                    for (s, step) in steps.enumerated() {
                        let nx = x + step.0, ny = y + step.1, nz = z + step.2
                        guard nx >= 0, ny >= 0, nz >= 0, nx < size.x, ny < size.y, nz < size.z else { continue }
                        let n = (nx * size.y + ny) * size.z + nz
                        neighbors[s] = (map.blocks[n], map.liquids[n])
                    }
                    let at = SIMD3(Float(x), Float(y), Float(z))
                    for kind in [own, wet] {
                        guard let model = table[Int(kind)] else { continue }
                        for face in model.faces {
                            if let side = face.side {
                                let next = neighbors[side]
                                if table[Int(next.block)]?.covers[side ^ 1] == true { continue }
                                if face.isClear, next.block == kind || next.liquid == kind { continue }
                            }
                            if face.isClear { clear.add(face, at) } else { solid.add(face, at) }
                        }
                    }
                }
            }
        }
        return (solid, clear)
    }

    private mutating func add(_ face: BlockModels.Face, _ at: SIMD3<Float>) {
        let start = UInt32(positions.count)
        for c in 0..<4 {
            positions.append(at + face.corners[c])
            uvs.append(face.uvs[c])
            colors.append(SIMD4(face.shade, face.shade, face.shade, 1))
        }
        indices += [start, start + 1, start + 2, start, start + 2, start + 3]
    }
}
